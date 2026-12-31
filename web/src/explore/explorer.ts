import {
  Material,
  MathUtils,
  Mesh,
  PCFShadowMap,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Raycaster,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from "three";

import { Meter } from "../city/meter";
import { Inside } from "./inside";
import { Outside } from "./outside";
import type { Flight } from "./breaker";
import { arrange } from "./labels";
import { places } from "./plan";
import { advance, repairs, type Repair } from "./repair";
import { Rig } from "./rig";
import { eye, near, slide, toward, turn, within, zoom, type Limits, type View } from "./view";

export interface Tap {
  kind: "place" | "door" | "thing";
  id: string;
}

const rest = 30; // seconds without a touch until the traffic stops
const walkIn = 900; // ms on the way to the door
const finger = 36; // pixels from a building that still count as a tap on it
const fade = 0.8; // seconds for a light to go out
const comeBack = 1.8;
/** How much light each attack leaves. */
const leaves: Record<string, number> = { "pull-the-plug": 0.45, "rush-hour": 0.75, "bad-update": 0.3, "slow-leak": 0.4, "empty-shelves": 0.6, "expired-badge": 0.3, echo: 0.6, fog: 1 };

/**
 * Explorer draws the city and moves the camera. The page around it holds the
 * words and buttons, and says what to show.
 */
export class Explorer {
  #renderer: WebGLRenderer;
  #camera = new PerspectiveCamera(40, 1, 0.5, 900);
  #host: HTMLElement;
  #outside = new Outside();
  #rooms = new Map<string, Inside>();
  #room: Inside | undefined;
  #place = "";
  #view: View;
  #goal: View;
  #speed = 12;
  #fails = new Map<string, { now: number; goal: number }>();
  #door = { id: "", now: 0, goal: 0 };
  #frame = 0;
  #last = 0;
  #time = 0;
  #touched = performance.now();
  #entering = 0;
  #sizes: ResizeObserver;
  #still = matchMedia("(prefers-reduced-motion: reduce)");
  #dots: number;
  #gaps: number[] = [];
  /** How slow it was, and with how many dots, before it got fewer of them. */
  #before = 0;
  #full = -1;
  /** The sizes of the labels. Asking the page for them each time is slow. */
  #sized = new WeakMap<HTMLElement, { w: number; h: number }>();
  /** The picture before this one was drawn just before it. */
  #flowing = false;
  #meter: Meter | undefined;
  #playing = false;
  /** What was done to each district, and when. */
  #strikes = new Map<string, Map<string, number>>();
  #job: { rig: Rig; kind: Repair; far: number; done: () => void } | undefined;

  #slow: (() => void) | undefined;
  /** In a match, how much of the lower edge belongs to buttons. */
  #kept = 0;
  /** The player has turned the city or come closer. */
  #steered = false;

  /** It tells when even fewer dots do not make it quick enough. */
  constructor(host: HTMLElement, slow?: () => void) {
    this.#slow = slow;
    this.#host = host;
    this.#dots = Math.min(devicePixelRatio, 2);
    this.#renderer = new WebGLRenderer({ antialias: this.#dots < 2, powerPreference: "low-power" });
    this.#renderer.setPixelRatio(this.#dots);
    this.#renderer.shadowMap.enabled = true;
    this.#renderer.shadowMap.type = PCFShadowMap;
    // Nothing that casts a shadow moves, so one picture of them is enough.
    this.#renderer.shadowMap.autoUpdate = false;
    this.#renderer.shadowMap.needsUpdate = true;
    host.prepend(this.#renderer.domElement);
    this.#fit();
    this.#view = this.#goal = this.#overview();
    // The first look comes down from the sky.
    if (!this.#still.matches) this.#view = { ...this.#goal, yaw: this.#goal.yaw - 0.7, pitch: 1, distance: this.#goal.distance * 1.5 };
    this.#speed = 2.4;
    this.#sizes = new ResizeObserver(() => {
      this.#fit();
      if (this.#kept && !this.#steered && !this.#room && this.#door.goal === 0) this.#goal = this.#overview();
      this.wake();
    });
    this.#sizes.observe(host);
    document.addEventListener("visibilitychange", this.wake);
    this.#renderer.domElement.addEventListener("webglcontextrestored", this.#restored);
    if (new URLSearchParams(location.search).has("fps")) this.#meter = new Meter();
    this.wake();
  }

  close() {
    this.#drop();
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#entering);
    this.#sizes.disconnect();
    document.removeEventListener("visibilitychange", this.wake);
    this.#meter?.close();
    for (const scene of [this.#outside.scene, ...[...this.#rooms.values()].map((r) => r.scene)]) free(scene);
    this.#renderer.dispose();
    this.#renderer.forceContextLoss();
    this.#renderer.domElement.remove();
  }

  /** Goes to a district, or with no name to the view over all of them. */
  visit(id: string) {
    this.#steered = false;
    this.#leave();
    this.#place = id;
    this.#fly(id ? this.#front(id) : this.#overview());
  }

  /** Through the door. It is done when the room can be seen. */
  enter(id: string): Promise<void> {
    this.#door = { id, now: 0, goal: 1 };
    const spot = this.#outside.doorSpots[id];
    const front = this.#front(id);
    if (spot && !this.#still.matches) this.#fly({ ...front, x: spot.x, y: spot.y, z: spot.z, pitch: 0.12, distance: 7 });
    return new Promise((done) => {
      this.#entering = window.setTimeout(() => {
        let r = this.#rooms.get(id);
        if (!r) {
          r = new Inside(id);
          this.#rooms.set(id, r);
        }
        r.light(this.#fails.get(id)?.now ?? 1);
        r.strike(this.#strikes.get(id) ?? new Map(), this.#time);
        r.move(this.#time);
        this.#room = r;
        this.#place = id;
        // The tools take the lower half of a phone, so the room moves up.
        const low = this.#playing && this.#camera.aspect < 1;
        this.#goal = { x: 0, y: low ? -4 : 0.6, z: 0, yaw: 0.45, pitch: 0.55, distance: this.#wide(19, 11.5) };
        this.#view = this.#still.matches ? this.#goal : { ...this.#goal, yaw: 0, pitch: 0.25, distance: this.#goal.distance * 0.6 };
        this.#speed = 3;
        this.touch();
        done();
      }, this.#still.matches ? 0 : walkIn);
    });
  }

  fail(id: string, down: boolean) {
    this.dim(id, Number(!down));
  }

  /** Shows all that a Breaker has done to a district. In a match the server says how much light is left. */
  strike(id: string, attacks: readonly string[], dims = true) {
    const old = this.#strikes.get(id);
    const all = new Map(attacks.map((a) => [a, old?.get(a) ?? this.#time]));
    this.#strikes.set(id, all);
    this.#outside.strike(id, all);
    if (this.#place === id) this.#room?.strike(all, this.#time);
    // Without motion an attack is there at once, as it looks a moment later.
    if (this.#still.matches) this.#time += 3;
    if (dims) {
      this.dim(id, Math.min(1, ...attacks.map((a) => leaves[a] ?? 0)));
      return;
    }
    if (this.#still.matches) {
      this.#outside.move(this.#time);
      this.#room?.move(this.#time);
    }
    this.touch();
  }

  /** A light from the sky on each of these districts. */
  beams(ids: readonly string[]) {
    this.#outside.beams(ids);
    this.touch();
  }

  /** Sends the computer Keepers to their places. */
  keepers(all: readonly Flight[]) {
    this.#outside.drones.aim(
      all.map((k, i) => {
        const spot = this.#outside.spots[k.place] ?? new Vector3((i - 0.5) * 14, 12, 0);
        // Beside the name of the place, on the side of the park.
        // A match looks at the city from further up, where the sign would hide it.
        // The one in front would have it right behind its sign.
        const aside = this.#kept && Math.abs(spot.x) < 1 ? 13 : 0;
        const [near, high] = this.#kept ? [0.52, 13] : [0.86, spot.y + 5];
        return { spot: new Vector3(spot.x * near, high, spot.z * near).add(new Vector3(i * 5 + aside, 0, 0)), busy: k.does === "mend" };
      }),
      this.#still.matches,
      // In a match it takes off from the park, and is big enough to be seen from there.
      this.#kept ? new Vector3(0, 16, 0) : undefined,
    );
    this.#outside.drones.size(this.#kept ? 2 : 1);
    this.touch();
  }

  /** Old news is shown at once. */
  dim(id: string, goal: number, old = false) {
    const now = this.#fails.get(id)?.now ?? 1;
    const fast = old || this.#still.matches;
    this.#fails.set(id, { now: fast ? goal : now, goal });
    if (fast) this.#light(id, goal);
    this.touch();
  }

  /** While somebody plays, the traffic does not stop, and the labels make room for the score. */
  play(on: boolean) {
    this.#playing = on;
    this.touch();
  }

  /** In a match no label ever leaves the picture, so a card always finds its target. */
  keep() {
    this.#kept = 1;
    this.#goal = this.#overview();
    if (this.#still.matches) this.#view = this.#goal;
    this.play(true);
  }

  /** The labels have other words, and so another size. Below them is something else. */
  relabel(below: number) {
    this.#kept = Math.max(1, below);
    this.#sized = new WeakMap();
    this.wake();
  }

  /** Brings the thing to repair. Until it is done, a drag moves its part. */
  work(tool: string, done: () => void) {
    this.#drop();
    if (!this.#room) return;
    const rig = new Rig(tool);
    rig.group.position.set(0, 0, 5.9);
    this.#room.scene.add(rig.group);
    this.#room.bench.intensity = 70;
    this.#job = { rig, kind: repairs[tool] ?? "pull", far: 0, done };
    this.#fly(this.#bench());
  }

  /** One push of the button instead of a drag. */
  help() {
    this.#turn(0.125);
  }

  drag(dx: number, dy: number, x = 0, y = 0) {
    const job = this.#job;
    if (job) {
      const box = this.#host.getBoundingClientRect();
      const middle = new Vector3(0, 2.05, 6.6).project(this.#camera);
      const at = { x: x - box.x - ((middle.x + 1) / 2) * box.width, y: y - box.y - ((1 - middle.y) / 2) * box.height };
      this.#turn(advance(job.kind, job.far, dx, dy, at) - job.far);
      return;
    }
    this.#steer(turn(this.#goal, dx, dy));
  }
  move(dx: number, dy: number) {
    if (this.#job) return;
    this.#steer(slide(this.#goal, dx, dy, this.#host.clientHeight));
  }
  zoom(by: number) {
    if (this.#job) return;
    this.#steer(zoom(this.#goal, by));
  }

  /** What is under a point of the page. */
  at(x: number, y: number): Tap | undefined {
    const r = this.#host.getBoundingClientRect();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(((x - r.x) / r.width) * 2 - 1, 1 - ((y - r.y) / r.height) * 2), this.#camera);
    const hits = ray.intersectObjects((this.#room ?? this.#outside).targets, false).map((h) => h.object.userData as Tap);
    if (this.#room) return hits[0];
    // The door is the way in only for somebody who stands before it.
    return hits.find((h) => h.kind === "door" && h.id === this.#place) ?? hits.find((h) => h.kind === "place");
  }

  /** The district whose building is next to a point. A finger often lands just beside one. */
  closest(x: number, y: number): string | undefined {
    const r = this.#host.getBoundingClientRect();
    const on = (v: Vector3) => {
      const p = v.project(this.#camera);
      return p.z < 1 ? new Vector2(r.x + ((p.x + 1) / 2) * r.width, r.y + ((1 - p.y) / 2) * r.height) : undefined;
    };
    let [best, far]: [string | undefined, number] = [undefined, finger];
    for (const { id, x: px, z } of places) {
      const top = this.#outside.spots[id];
      const [a, b] = [on(new Vector3(px, 0, z)), top && on(top.clone())];
      if (!a || !b) continue;
      const line = b.clone().sub(a);
      const k = MathUtils.clamp(new Vector2(x, y).sub(a).dot(line) / Math.max(1, line.lengthSq()), 0, 1);
      const away = a.addScaledVector(line, k).distanceTo(new Vector2(x, y));
      if (away < far) [best, far] = [id, away];
    }
    return best;
  }

  /** Somebody is here, so the city stays alive for a while. */
  touch() {
    this.#touched = performance.now();
    this.wake();
  }

  wake = () => {
    if (document.hidden) this.#flowing = false;
    else if (this.#frame === 0) this.#frame = requestAnimationFrame(this.#draw);
  };

  #restored = () => {
    this.#renderer.shadowMap.needsUpdate = true;
    this.wake();
  };

  #turn(by: number) {
    const job = this.#job;
    if (!job || job.far === 1) return;
    job.far = Math.min(1, Math.max(0, job.far + by));
    job.rig.set(job.far);
    this.touch();
    if (job.far === 1) job.done();
  }

  #drop() {
    if (!this.#job) return;
    const { group } = this.#job.rig;
    group.removeFromParent();
    if (this.#room) this.#room.bench.intensity = 0;
    free(group);
    this.#job = undefined;
  }

  #bench(): View {
    return { x: 0, y: 1.5, z: 5.9, yaw: 0, pitch: 0.1, distance: this.#wide(13, 3.7) };
  }

  #leave() {
    clearTimeout(this.#entering);
    this.#drop();
    if (this.#room) {
      this.#room = undefined;
      this.#view = { ...this.#front(this.#place), distance: 12 };
    }
    this.#door.goal = 0;
  }

  /** Far enough away to see something of this width. */
  #wide(least: number, half: number) {
    const across = Math.tan(MathUtils.degToRad(this.#camera.fov) / 2) * this.#camera.aspect;
    return Math.max(least, half / across);
  }

  #overview(): View {
    // Straight from the front all five signs have room, and a little more sky.
    if (this.#kept) return { x: 0, y: 6, z: 0, yaw: 0, pitch: 0.62, distance: this.#wide(146, 52) };
    return { x: 0, y: 0, z: 0, yaw: 0.35, pitch: 0.62, distance: this.#wide(138, 52) };
  }

  #front(id: string): View {
    const p = places.find((x) => x.id === id);
    if (!p) return this.#overview();
    // From the middle of the city, where the doors look.
    const top = this.#outside.spots[id]?.y ?? 0;
    return { x: p.x, y: top * 0.3 - (this.#playing ? 4 : 0), z: p.z, yaw: p.angle + Math.PI + 0.35, pitch: 0.42, distance: this.#wide(Math.max(46, top * 2.1), 15.5) * (this.#playing ? 1.12 : 1) };
  }

  #fly(goal: View) {
    this.#goal = goal;
    this.#speed = 3.2;
    if (this.#still.matches) this.#view = goal;
    this.touch();
  }

  #steer(v: View) {
    const limits: Limits = this.#room
      ? { near: 7, far: this.#wide(26, 15), reach: 7, low: 0.08, high: 1.45 }
      : { near: 13, far: this.#wide(210, 74), reach: 62, low: 0.1, high: 1.5 };
    this.#goal = within(v, limits);
    this.#steered = true;
    this.#speed = 14;
    this.touch();
  }

  #light(id: string, lit: number) {
    this.#outside.light(id, lit);
    if (this.#still.matches) this.#outside.move(this.#time);
    if (this.#place !== id) return;
    this.#room?.light(lit);
    this.#room?.move(this.#time);
  }

  #fit() {
    const [w, h] = [Math.max(1, this.#host.clientWidth), Math.max(1, this.#host.clientHeight)];
    this.#camera.aspect = w / h;
    // An upright phone gets a wider look, or the city would be tiny.
    this.#camera.fov = w < h ? 56 : 40;
    this.#camera.updateProjectionMatrix();
    this.#renderer.setSize(w, h);
  }

  #draw = (now: number) => {
    this.#frame = 0;
    const busy = this.#moving();
    const alive = !this.#still.matches && (this.#playing || now - this.#touched < rest * 1000);
    if (!busy && alive && !this.#meter && now - this.#last < 30) {
      // Traffic alone looks smooth enough with half of the pictures.
      this.wake();
      return;
    }
    // After a pause the city goes on from where it was.
    const seconds = this.#flowing ? Math.min(0.5, (now - this.#last) / 1000) : 0.016;
    if (this.#flowing && !this.#meter) this.#measure(now - this.#last);
    this.#last = now;
    this.#view = this.#still.matches || near(this.#view, this.#goal) ? this.#goal : toward(this.#view, this.#goal, seconds, this.#speed);
    for (const [id, f] of this.#fails) {
      if (f.now === f.goal) continue;
      f.now = approach(f.now, f.goal, seconds / (f.goal > f.now ? comeBack : fade));
      this.#light(id, f.now);
    }
    if (this.#door.now !== this.#door.goal) {
      this.#door.now = this.#still.matches ? this.#door.goal : approach(this.#door.now, this.#door.goal, seconds * 2);
      this.#outside.open(this.#door.id, this.#door.now);
    }
    if (alive) {
      this.#time += seconds;
      (this.#room ?? this.#outside).move(this.#time);
    } else if (busy) this.#room?.move(this.#time);

    const e = eye(this.#view);
    this.#camera.position.set(e.x, Math.max(0.6, e.y), e.z);
    this.#camera.lookAt(this.#view.x, this.#view.y, this.#view.z);
    this.#camera.updateMatrixWorld();
    this.#renderer.render((this.#room ?? this.#outside).scene, this.#camera);
    this.#label();
    this.#meter?.count(now);
    this.#flowing = alive || this.#moving() || this.#meter !== undefined;
    if (this.#flowing) this.wake();
  };

  #moving() {
    return this.#view !== this.#goal || this.#door.now !== this.#door.goal || [...this.#fails.values()].some((f) => f.now !== f.goal);
  }

  /** A phone that cannot follow gets fewer dots, which it draws faster. */
  #measure(gap: number) {
    this.#gaps.push(gap);
    const enough = gap > 100 ? 6 : 20;
    if (this.#gaps.length < enough) return;
    const middle = this.#gaps.toSorted((a, b) => a - b)[this.#gaps.length >> 1] ?? 0;
    this.#gaps = [];
    // Fewer dots did not help, so the graphics are not what is slow.
    if (this.#before > 0 && middle > this.#before * 0.8) {
      this.#dots = this.#full;
      this.#full = 0;
      this.#before = 0;
      this.#renderer.setPixelRatio(this.#dots);
      this.#fit();
      return;
    }
    this.#before = 0;
    // Traffic alone is drawn every 33 ms, so that is not a slow phone yet.
    const least = middle > 100 ? 0.4 : 0.75;
    if (middle > 150 && (this.#dots <= least || this.#full === 0)) this.#slow?.();
    if (middle < 40 || this.#dots <= least || this.#full === 0) return;
    this.#before = middle;
    this.#full = this.#dots;
    this.#dots = Math.max(least, this.#dots * (middle > 100 ? 0.5 : 0.75));
    this.#renderer.setPixelRatio(this.#dots);
    this.#fit();
  }

  /** Puts the labels of the page over the things that they name. */
  #label() {
    const spots: Partial<Record<string, Vector3>> = this.#room ? this.#room.spots : { ...this.#outside.spots, ...(this.#place && { door: this.#outside.doorSpots[this.#place] }) };
    const [w, h] = [this.#host.clientWidth, this.#host.clientHeight];
    const labels: { e: HTMLElement; x: number; y: number; w: number; h: number }[] = [];
    this.#host.querySelectorAll<HTMLElement>("[data-spot]").forEach((e) => {
      const spot = spots[e.dataset["spot"] ?? ""];
      const p = spot && new Vector3().copy(spot).project(this.#camera);
      // Behind the camera, left is right and up is down.
      if (p && p.z > 1) p.set(-p.x, -p.y, p.z);
      const seen = p !== undefined && (this.#kept > 0 || (p.z < 1 && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05));
      e.style.visibility = seen ? "visible" : "hidden";
      if (!seen) return;
      const size = this.#sized.get(e) ?? { w: e.offsetWidth, h: e.offsetHeight };
      this.#sized.set(e, size);
      labels.push({ e, x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h, ...size });
    });
    // Below the bar at the top.
    arrange(labels, { w, top: this.#kept ? 4 : this.#playing ? 122 : 64, bottom: h - this.#kept });
    for (const l of labels) {
      l.e.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  }
}

const approach = (now: number, goal: number, by: number) => (now < goal ? Math.min(goal, now + by) : Math.max(goal, now - by));

function free(scene: Object3D) {
  scene.traverse((o) => {
    if (!(o instanceof Mesh || o instanceof Points)) return;
    const { geometry, material } = o as Mesh;
    geometry.dispose();
    for (const m of Array.isArray(material) ? material : [material]) {
      if (m instanceof PointsMaterial) m.map?.dispose();
      if (m instanceof Material) m.dispose();
    }
  });
}
