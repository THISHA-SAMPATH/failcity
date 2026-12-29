// The page forbids code made from text, which PixiJS would otherwise use.
import "pixi.js/unsafe-eval";
import { Container, Graphics, Sprite, Texture, Ticker, WebGLRenderer } from "pixi.js";

import { State } from "../gen/failcity/v1/game_pb";
import { colours, districts, rowOf, shade } from "./buildings";
import { delay, type Lights } from "./scene";
import { camera, corners, faces, type Box, type Camera, type Drum, type Spot, type Vault, type Wall } from "./solid";

const sweep = 700; // ms that darkness or light needs to cross a district
const fade = 180;

interface Pane {
  sprite: Sprite;
  lamp: number;
  x: number;
  y: number;
  rank: number;
  light: number;
  goal: number;
  from: number;
  startsAt: number;
}

interface Tower {
  box: Container;
  width: number;
  height: number;
  wall: number;
  bodies: Graphics[];
  ground?: Graphics;
  out?: Graphics;
  glow?: Sprite;
  panes: Pane[];
  lit?: number;
  state?: State;
}

// The same city every time, without a seed to pass around.
const scatter = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

const mix = (a: number, b: number, k: number) => {
  const part = (shift: number) => Math.round(((a >> shift) & 255) * (1 - k) + ((b >> shift) & 255) * k) << shift;
  return part(16) | part(8) | part(0);
};

type AddPane = (x: number, y: number, w: number, h: number, slope: number, lamp: number) => void;
interface Step {
  x: number;
  y: number;
}

/** Windows in even rows on a wall. */
function windows(wall: Wall, step: Step, lamp: number, pane: AddPane) {
  const across = Math.floor((wall.width - 1) / step.x);
  const up = Math.floor((wall.height - 3) / step.y);
  const left = (wall.width - across * step.x) / 2 + step.x * 0.18;
  for (let i = 0; i < across; i++) {
    for (let j = 0; j < up; j++) {
      const x = left + i * step.x;
      pane(wall.x + x, wall.y + x * wall.slope + 4 + j * step.y, step.x * 0.64, step.y * 0.62, wall.slope, lamp);
    }
  }
}

function drawBox(g: Graphics, see: Camera, p: Box, step: Step, pane: AddPane) {
  const top = (p.base ?? 0) + p.h;
  const { left, right } = faces(see, p);
  g.poly(corners(left)).fill(shade.left).poly(corners(right)).fill(shade.right);
  g.poly([see.at(p.x, p.z, top), see.at(p.x + p.w, p.z, top), see.at(p.x + p.w, p.z + p.d, top), see.at(p.x, p.z + p.d, top)]).fill(shade.roof);
  windows(left, step, colours.lamp, pane);
  windows(right, step, colours.lampAside, pane);
}

function drawDrum(g: Graphics, see: Camera, p: Drum, pane: AddPane) {
  const [base, waist, top] = [p.base ?? 0, p.waist ?? 1, p.top ?? 1];
  const [rx, ry] = [p.r * see.a * Math.SQRT2, p.r * see.b * Math.SQRT2];
  // The edge bends through the radius at the foot, in the middle and on top.
  const radius = (k: number) => (1 - k) * (1 - 2 * k) + 4 * k * (1 - k) * waist + k * (2 * k - 1) * top;
  const middle = (k: number) => see.at(p.x, p.z, base + p.h * k);
  const steps = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
  // The part of the outside between two angles, seen from the front.
  const side = (from: number, to: number): Spot[] => [
    ...steps.map((k) => {
      const turn = from + (to - from) * k;
      return { x: middle(0).x + Math.cos(turn) * rx, y: middle(0).y + Math.sin(turn) * ry };
    }),
    ...steps.map((k) => ({ x: middle(k).x + Math.cos(to) * rx * radius(k), y: middle(k).y + Math.sin(to) * ry * radius(k) })),
    ...steps.toReversed().map((k) => ({ x: middle(k).x + Math.cos(from) * rx * radius(k), y: middle(k).y + Math.sin(from) * ry * radius(k) })),
  ];
  const tones = [shade.right, 0xb0b0b0, shade.left, 0xdcdcdc];
  tones.forEach((tone, i) => g.poly(side((i * Math.PI) / 4, ((i + 1) * Math.PI) / 4)).fill(tone));
  const roof = middle(1);
  if (top > 0.1) g.ellipse(roof.x, roof.y, rx * top, ry * top).fill(shade.roof);
  if (p.open) g.ellipse(roof.x, roof.y, rx * top * 0.8, ry * top * 0.8).fill(shade.inside);
  if (!p.lights) return;
  const height = p.h * see.rise;
  for (const turn of [0.18, 0.32, 0.46, 0.6, 0.74, 0.88]) {
    const wide = rx * 0.27 * Math.sin(turn * Math.PI);
    const slope = (-ry * Math.cos(turn * Math.PI)) / rx;
    pane(roof.x + Math.cos(turn * Math.PI) * rx - wide / 2, roof.y + Math.sin(turn * Math.PI) * ry + height * 0.3, wide, height * 0.4, slope, turn < 0.4 ? colours.lampAside : colours.lamp);
  }
}

function drawVault(g: Graphics, see: Camera, p: Vault, step: Step, pane: AddPane) {
  const base = p.base ?? 0;
  const count = 12;
  const edge = (x: number, i: number) => {
    const turn = (i / count) * Math.PI;
    return see.at(x, p.z + (p.d / 2) * (1 + Math.cos(turn)), base + p.h * Math.sin(turn));
  };
  for (let i = count - 1; i >= 0; i--) {
    const light = Math.round(0xcc + 0x33 * Math.sin(((i + 0.5) / count) * Math.PI));
    g.poly([edge(p.x, i), edge(p.x, i + 1), edge(p.x + p.w, i + 1), edge(p.x + p.w, i)]).fill(light * 0x10101);
  }
  g.poly(Array.from({ length: count + 1 }, (_, i) => edge(p.x + p.w, i))).fill(shade.right);
  // One row of windows, as wide as the arch is at their upper edge.
  const width = p.d * see.a * 0.62;
  const start = see.at(p.x + p.w, p.z + p.d * 0.81, base + p.h * 0.62);
  windows({ ...start, width, height: step.y + 3, slope: -see.b / see.a }, step, colours.lampAside, pane);
}

function tree(g: Graphics, see: Camera, x: number, z: number) {
  const foot = see.at(x, z, 0);
  const [wide, tall] = [see.a * 0.055, see.a * 0.2];
  g.rect(foot.x - 1, foot.y - tall * 0.3, 2, tall * 0.3).fill(colours.deep);
  g.poly([foot.x - wide, foot.y - tall * 0.25, foot.x, foot.y - tall, foot.x + wide, foot.y - tall * 0.25]).fill(colours.leaf);
  g.poly([foot.x, foot.y - tall * 0.2, foot.x, foot.y - tall, foot.x + wide, foot.y - tall * 0.25]).fill(0x357059);
}

/**
 * The land of one district, with the shadows of its buildings. The plots do not
 * touch and nothing joins them: a road would tell who needs whom.
 */
function plot(see: Camera, parts: readonly (Box | Drum | Vault)[]): Graphics {
  const g = new Graphics();
  const flat = (x: number, z: number, w: number, d: number) => [see.at(x, z, 0), see.at(x + w, z, 0), see.at(x + w, z + d, 0), see.at(x, z + d, 0)];
  const slope = see.b / see.a;
  g.poly(corners({ ...see.at(0, 1, 0), width: see.a, height: see.deck, slope })).fill(0x1f4a50);
  g.poly(corners({ ...see.at(1, 1, 0), width: see.a, height: see.deck, slope: -slope })).fill(0x17383e);
  g.poly(flat(0, 0, 1, 1)).fill(colours.kerb).poly(flat(0.02, 0.02, 0.96, 0.96)).fill(colours.ground);
  for (const p of parts) {
    if (p.kind === "vault") continue;
    const [x, z, w, d] = p.kind === "drum" ? [p.x, p.z - p.r * 0.7, p.r, p.r * 1.4] : [p.x, p.z, p.w, p.d];
    g.poly(flat(x, z, Math.min(0.98 - x, w + p.h * 0.45), d)).fill(colours.shadow);
  }
  return g;
}

function softLight(): Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return Texture.from(c);
}

/**
 * City draws the districts into the places that the page leaves for them, the
 * elements with data-art. It draws only while something changes.
 */
export class City {
  #renderer: WebGLRenderer;
  #stage: HTMLElement;
  #root = new Container();
  #towers = new Map<string, Tower>();
  #lights: Lights[] = [];
  #glow = softLight();
  #frame = 0;
  #sizes: ResizeObserver;
  #still = matchMedia("(prefers-reduced-motion: reduce)");
  #meter: Meter | undefined;

  private constructor(host: HTMLElement, stage: HTMLElement, renderer: WebGLRenderer) {
    this.#stage = stage;
    this.#renderer = renderer;
    host.append(renderer.canvas);
    this.#sizes = new ResizeObserver(() => {
      this.#lay();
    });
    this.#sizes.observe(stage);
    stage.querySelectorAll("[data-art]").forEach((e) => {
      this.#sizes.observe(e);
    });
    renderer.canvas.addEventListener("webglcontextrestored", this.#wake);
    document.addEventListener("visibilitychange", this.#wake);
    if (new URLSearchParams(location.search).has("fps")) {
      this.#meter = new Meter();
    }
  }

  static async open(host: HTMLElement, stage: HTMLElement): Promise<City> {
    // PixiJS would wake up for every frame to tidy its memory, which costs
    // battery and is not needed for a city this small.
    Ticker.system.autoStart = false;
    Ticker.system.stop();
    const renderer = new WebGLRenderer();
    await renderer.init({
      width: 1,
      height: 1,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      // More dots than this cost a phone much and show little.
      resolution: Math.min(devicePixelRatio, 2),
      skipExtensionImports: true,
    });
    return new City(host, stage, renderer);
  }

  close() {
    cancelAnimationFrame(this.#frame);
    this.#sizes.disconnect();
    document.removeEventListener("visibilitychange", this.#wake);
    this.#meter?.close();
    this.#root.destroy({ children: true });
    this.#glow.destroy(true);
    this.#renderer.destroy({ removeView: true });
  }

  /** Shows the lights. With a jump there is no wave, because it is old news. */
  show(lights: Lights[], jump: boolean) {
    this.#lights = lights;
    const now = performance.now();
    for (const l of lights) {
      const tower = this.#towers.get(l.id);
      if (tower) this.#light(tower, l, jump || this.#still.matches ? undefined : now);
    }
    this.#wake();
  }

  #wake = () => {
    if (this.#frame === 0 && !document.hidden) {
      this.#frame = requestAnimationFrame(this.#draw);
    }
  };

  #draw = (now: number) => {
    this.#frame = 0;
    let moving = false;
    for (const tower of this.#towers.values()) {
      moving = this.#step(tower, now) || moving;
    }
    this.#renderer.render(this.#root);
    this.#meter?.count(now);
    if (moving || this.#meter) this.#wake();
  };

  /** Follows the page. A clue that appears moves the rows below it. */
  #lay() {
    const stage = this.#stage.getBoundingClientRect();
    const [w, h] = [Math.ceil(stage.width), Math.ceil(stage.height)];
    if (w === 0 || h === 0) return;
    if (w !== this.#renderer.screen.width || h !== this.#renderer.screen.height) {
      this.#renderer.resize(w, h);
    }
    this.#stage.querySelectorAll<HTMLElement>("[data-art]").forEach((e) => {
      const id = e.dataset["art"] ?? "";
      const r = e.getBoundingClientRect();
      let tower = this.#towers.get(id);
      if (!tower || Math.abs(tower.width - r.width) > 1 || Math.abs(tower.height - r.height) > 1) {
        tower?.box.destroy({ children: true });
        tower = this.#build(id, r.width, r.height);
        this.#towers.set(id, tower);
        this.#root.addChild(tower.box);
        const l = this.#lights.find((x) => x.id === id);
        if (l) this.#light(tower, l, undefined);
      }
      // Whole pixels, or the windows would look different after each move.
      tower.box.position.set(Math.round(r.x - stage.x), Math.round(r.y - stage.y));
    });
    this.#wake();
  }

  #build(id: string, width: number, height: number): Tower {
    const plan = districts[id];
    const tower: Tower = { box: new Container(), width, height, wall: plan?.wall ?? 0xffffff, bodies: [], panes: [] };
    if (!plan) return tower;
    const see = camera(width, height);
    // A row in the list on a phone has no room for a plot of land.
    const small = height < 60;
    if (!small) {
      const glow = new Sprite(this.#glow);
      glow.position.set(-width * 0.2, height * 0.05);
      glow.setSize(width * 1.4, height * 1.1);
      glow.tint = colours.lamp;
      tower.glow = glow;
      tower.ground = plot(see, plan.parts.filter((p) => p.kind !== "vault" && !p.base));
      tower.box.addChild(glow, tower.ground);
    }
    const seed = Object.keys(districts).indexOf(id) * 1009;
    const pane: AddPane = (x, y, w, h, slope, lamp) => {
      const sprite = new Sprite(Texture.WHITE);
      sprite.position.set(x, y);
      sprite.setSize(w * Math.hypot(1, slope), h);
      sprite.skew.y = Math.atan(slope);
      sprite.tint = colours.deep;
      tower.box.addChild(sprite);
      const rank = scatter(seed + tower.panes.length);
      tower.panes.push({ sprite, lamp, x, y, rank, light: 0, goal: 0, from: 0, startsAt: 0 });
    };
    const step = small ? { x: 5, y: 6 } : { x: Math.max(5, Math.min(10, width / 20)), y: Math.max(8, Math.min(13, height / 14)) };
    // One part after the other, so that a wall also covers windows behind it.
    for (const p of small ? rowOf(id) : plan.parts) {
      const g = new Graphics();
      tower.bodies.push(g);
      tower.box.addChild(g);
      if (p.kind === "box") drawBox(g, see, p, step, pane);
      else if (p.kind === "drum") drawDrum(g, see, p, pane);
      else drawVault(g, see, p, step, pane);
    }
    if (small) return tower;
    const signs = new Graphics();
    for (const [x, z] of plan.trees) tree(signs, see, x, z);
    for (const sign of plan.sign?.(see) ?? []) {
      // The dark copy beside it is the thickness of the sign.
      signs.poly(sign.map((q) => ({ x: q.x + 2, y: q.y - 1 }))).fill(0x8fa5a3).poly(sign).fill(colours.paper);
    }
    const out = new Graphics();
    const [cx, cy, r] = [width / 2, height * 0.6, Math.min(18, width * 0.14)];
    for (const [away, colour] of [[2.5, colours.deep], [0, colours.breaker]] as const) {
      out.moveTo(cx - r + away, cy - r + away).lineTo(cx + r + away, cy + r + away).moveTo(cx + r + away, cy - r + away).lineTo(cx - r + away, cy + r + away);
      out.stroke({ width: 6, color: colour, cap: "round" });
    }
    tower.out = out;
    tower.box.addChild(signs, out);
    return tower;
  }

  /** Sets where each window is going, and when. No time means at once. */
  #light(tower: Tower, l: Lights, now: number | undefined) {
    if (tower.lit === l.lit && tower.state === l.state) return;
    tower.lit = l.lit;
    tower.state = l.state;
    const order = this.#order(tower, l);
    // The brightest share stays lit, whatever the windows' places are.
    const ranked = [...tower.panes].sort((a, b) => a.rank - b.rank);
    ranked.forEach((p, i) => {
      const goal = i < Math.round(l.lit * ranked.length) ? 1 : 0;
      if (now === undefined) {
        p.light = p.from = p.goal = goal;
        p.startsAt = -Infinity;
      } else if (goal !== p.goal) {
        p.from = p.light;
        p.goal = goal;
        p.startsAt = now + order(p) * sweep;
      }
    });
  }

  /** From 0 to 1: which window changes first. */
  #order(tower: Tower, l: Lights): (p: Pane) => number {
    const cause = this.#towers.get(l.from[0] ?? "");
    if (!cause) return (p) => scatter(p.rank * 991);
    return (p) => delay(cause.box, tower.box, p, tower);
  }

  /** Moves one district on. True while there is more to come. */
  #step(tower: Tower, now: number): boolean {
    let moving = false;
    let sum = 0;
    for (const p of tower.panes) {
      if (p.light !== p.goal) {
        const k = Math.min(1, Math.max(0, (now - p.startsAt) / fade));
        p.light = p.from + (p.goal - p.from) * k;
        moving ||= p.light !== p.goal;
      }
      p.sprite.tint = mix(colours.deep, p.lamp, p.light);
      sum += p.light;
    }
    const lit = tower.panes.length > 0 ? sum / tower.panes.length : 0;
    const tint = mix(colours.dark, tower.wall, Math.min(1, lit * 4));
    for (const body of tower.bodies) body.tint = tint;
    if (tower.ground) tower.ground.tint = mix(0x9aa8a8, 0xffffff, lit);
    if (tower.glow) tower.glow.alpha = lit * 0.16;
    if (tower.out) tower.out.visible = tower.state === State.DOWN && !moving;
    return moving;
  }
}

/** Shows how smooth the drawing is, for a page opened with ?fps. */
class Meter {
  #text = document.createElement("output");
  #times: number[] = [];

  constructor() {
    this.#text.className = "fps";
    document.body.append(this.#text);
  }

  count(now: number) {
    this.#times.push(now);
    const first = this.#times[0] ?? now;
    if (now - first < 1000) return;
    const gaps = this.#times.slice(1).map((t, i) => t - (this.#times[i] ?? t));
    this.#text.textContent = `${String(Math.round((gaps.length * 1000) / (now - first)))} fps, slowest ${String(Math.round(Math.max(...gaps)))} ms`;
    this.#times = [now];
  }

  close() {
    this.#text.remove();
  }
}
