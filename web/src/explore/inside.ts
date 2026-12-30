import {
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  PointLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Scene,
  Vector3,
  type Object3D,
} from "three";

import { colours, districts } from "../city/buildings";
import { Accident } from "./effects";
import { Model, scatter, type Built } from "./model";
import { room, rooms, type Thing } from "./plan";
import { Strikes } from "./strikes";

const metal = 0x8fa5a3;
const pale = 0xdfe8e5;
const dark = 0x22383f;
const screen = 0x7fe0cf;
const red = 0xd2526f;

/** A part that turns or slides while the place has power. */
type Motion = (time: number) => void;
interface Work {
  m: Model;
  /** Adds a part that is not joined with the rest, so that it can move. */
  part: (make: (m: Model) => void, x: number, y: number, z: number) => Object3D;
  motions: Motion[];
  shaking: Object3D[];
}

const desk = (m: Model, x: number, z: number, w: number, turn = 0) =>
  m.box({ w, h: 0.12, d: 1.1 }, pale, x, 1, z, turn).box({ w: w - 0.3, h: 1, d: 0.8 }, 0x6f8b90, x, 0, z, turn);

/** How each thing looks. Its place comes from the plan. */
const makers: Record<string, (w: Work, t: Thing) => void> = {
  servers: ({ part, shaking }, t) => {
    // They are a part of their own, because broken ones shake.
    shaking.push(part((r) => {
      for (let i = 0; i < 5; i++) r.box({ w: 1.6, h: t.h, d: 1.6 }, dark, (i - 2) * 1.78, 0, 0).box({ w: 1.4, h: t.h - 0.4, d: 0.06 }, 0x0f2329, (i - 2) * 1.78, 0.2, 0.8);
    }, t.x, 0, t.z));
  },
  turbine: ({ m, part, motions }, t) => {
    m.box({ w: 7.6, h: 0.7, d: 3 }, 0x55696e, t.x, 0, t.z).roll(1.5, 4.4, 0xb9c4c4, t.x + 0.9, 2.3, t.z).roll(0.9, 1.4, 0x7d8f96, t.x + 3.6, 2.3, t.z).roll(1.65, 0.3, colours.kerb, t.x - 0.4, 2.3, t.z).roll(1.65, 0.3, colours.kerb, t.x + 2.2, 2.3, t.z);
    const fan = part((f) => {
      f.roll(0.45, 0.8, pale, 0, 0, 0);
      for (let i = 0; i < 3; i++) f.box({ w: 0.12, h: 3.6, d: 0.5 }, pale, 0, -1.8, 0);
    }, t.x - 2, 2.3, t.z);
    // Three blades, each a third of a turn from the last.
    const blades = [part((f) => f.box({ w: 0.14, h: 3.6, d: 0.55 }, 0xc9d6d3, 0, -1.8, 0), t.x - 2.05, 2.3, t.z), part((f) => f.box({ w: 0.14, h: 3.6, d: 0.55 }, 0xc9d6d3, 0, -1.8, 0), t.x - 2.1, 2.3, t.z)];
    motions.push((time) => {
      fan.rotation.x = time * 2.4;
      blades.forEach((b, i) => { b.rotation.x = time * 2.4 + ((i + 1) * Math.PI) / 3; });
    });
  },
  batteries: ({ m }, t) => {
    for (let i = 0; i < 4; i++) {
      const x = t.x + (i - 1.5) * 1.45;
      m.box({ w: 1.2, h: 1.7, d: 2.4 }, 0x49767f, x, 0, t.z).drum(0.14, 0.14, 0.3, red, x - 0.3, 1.7, t.z, 8).drum(0.14, 0.14, 0.3, pale, x + 0.3, 1.7, t.z, 8);
      for (let j = 0; j < 3; j++) m.shine({ w: 0.7, h: 0.16, d: 0.06 }, 0x8fe39a, x, 0.4 + j * 0.35, t.z + 1.22);
    }
  },
  panel: ({ m }, t) => {
    desk(m, t.x, t.z, 5.6);
    for (let i = 0; i < 3; i++) {
      const x = t.x + (i - 1) * 1.8;
      m.box({ w: 1.5, h: 1.05, d: 0.12 }, dark, x, 1.35, t.z - 0.2).shine({ w: 1.3, h: 0.85, d: 0.04 }, 0x174b52, x, 1.45, t.z - 0.12);
      for (let j = 0; j < 5; j++) m.shine({ w: 0.16, h: 0.15 + scatter(i * 9 + j) * 0.55, d: 0.03 }, screen, x - 0.46 + j * 0.23, 1.52, t.z - 0.08);
    }
  },
  board: ({ m, part, motions }, t) => {
    m.box({ w: t.w, h: 3.9, d: 0.3 }, dark, t.x, 1.4, t.z).shine({ w: t.w - 0.4, h: 3.5, d: 0.06 }, 0x12363d, t.x, 1.6, t.z + 0.16);
    for (let i = 0; i < 12; i++) {
      const bar = part((b) => b.shine({ w: 0.4, h: 1, d: 0.06 }, i % 4 === 1 ? 0xf58aa4 : screen, 0, 0, 0), t.x + (i - 5.5) * 0.65, 1.9, t.z + 0.22);
      motions.push((time) => { bar.scale.y = 1.5 + Math.sin(time * 0.9 + i * 0.8) * 0.7 + Math.sin(time * 0.37 + i * 2) * 0.5; });
    }
  },
  desks: ({ m }, t) => {
    for (const z of [-1.5, 1.5]) for (const x of [-2.6, 0, 2.6]) {
      desk(m, t.x + x, t.z + z, 2.2).box({ w: 0.7, h: 0.55, d: 0.7 }, 0x3f8894, t.x + x, 0, t.z + z + 0.95 * Math.sign(z) * -1);
      for (const s of [-0.45, 0.45]) m.box({ w: 0.8, h: 0.6, d: 0.08 }, dark, t.x + x + s, 1.25, t.z + z).shine({ w: 0.7, h: 0.5, d: 0.1 }, s < 0 ? screen : colours.lampAside, t.x + x + s, 1.3, t.z + z);
    }
  },
  vault: ({ m }, t) => {
    m.box({ w: t.w, h: t.h, d: 1.6 }, 0x55696e, t.x, 0, t.z - 0.6);
    m.ring(1.7, 0.24, pale, t.x, 2.3, t.z + 0.3).ring(0.6, 0.12, pale, t.x, 2.3, t.z + 0.75);
    m.box({ w: 2.3, h: 2.3, d: 0.4 }, metal, t.x, 1.15, t.z + 0.3).box({ w: 0.14, h: 1.3, d: 0.14 }, pale, t.x, 1.65, t.z + 0.72).box({ w: 1.3, h: 0.14, d: 0.14 }, pale, t.x, 2.23, t.z + 0.72);
  },
  pumps: ({ m, part, motions }, t) => {
    for (let i = 0; i < 3; i++) {
      const x = t.x + (i - 1) * 2.8;
      m.box({ w: 2, h: 0.4, d: 2.6 }, 0x55696e, x, 0, t.z).drum(0.9, 0.9, 1.9, 0x4f8fc0, x, 0.4, t.z).drum(0.95, 0.4, 0.5, 0x7fb6d8, x, 2.3, t.z).drum(0.22, 0.22, 3, metal, x, 0.4, t.z - 1.3, 10);
      const wheel = part((w) => w.ring(0.6, 0.12, colours.lampAside, 0, 0, 0).box({ w: 1.1, h: 0.12, d: 0.1 }, colours.lampAside, 0, -0.06, 0).box({ w: 0.12, h: 1.1, d: 0.1 }, colours.lampAside, 0, -0.55, 0), x, 1.4, t.z + 1);
      motions.push((time) => { wheel.rotation.z = -time * (1.6 + i * 0.2); });
    }
    m.roll(0.24, 8.2, metal, t.x, 3.2, t.z - 1.3);
  },
  tank: ({ m }, t) => {
    m.drum(2.3, 2.3, 0.4, 0x55696e, t.x, 0, t.z, 32).drum(2.1, 2.1, 2.8, 0x3fa3c8, t.x, 0.4, t.z, 32).drum(2.1, 2.1, 0.06, 0x9fdcf0, t.x, 3.2, t.z, 32);
    for (let i = 0; i < 8; i++) m.box({ w: 0.12, h: 3.9, d: 0.12 }, pale, t.x + Math.cos((i * Math.PI) / 4) * 2.2, 0.3, t.z + Math.sin((i * Math.PI) / 4) * 2.2);
    m.drum(2.35, 2.35, 0.16, pale, t.x, 4.1, t.z, 32);
  },
  valves: ({ m }, t) => {
    for (const y of [0.7, 1.9]) m.roll(0.3, t.w, 0x4f8fc0, t.x, y, t.z - 0.2);
    for (let i = 0; i < 3; i++) {
      const x = t.x + (i - 1) * 2.2;
      m.box({ w: 0.7, h: 2.7, d: 0.7 }, 0x55696e, x, 0, t.z - 0.2).ring(0.55, 0.12, red, x, 1.9, t.z + 0.45).box({ w: 1, h: 0.12, d: 0.1 }, red, x, 1.84, t.z + 0.45).drum(0.09, 0.09, 0.1, pale, x, 2.7, t.z - 0.2, 8);
    }
  },
  beds: ({ m }, t) => {
    for (const x of [-2.8, 0, 2.8]) {
      m.box({ w: 1.9, h: 0.5, d: 4 }, metal, t.x + x, 0.35, t.z).box({ w: 1.8, h: 0.35, d: 3.9 }, 0xffffff, t.x + x, 0.85, t.z).box({ w: 1.84, h: 0.1, d: 2.5 }, 0x7fb6c9, t.x + x, 1.2, t.z + 0.7).box({ w: 1.3, h: 0.24, d: 0.7 }, 0xeef4f1, t.x + x, 1.2, t.z - 1.4).box({ w: 1.9, h: 1.7, d: 0.14 }, pale, t.x + x, 0, t.z - 2);
    }
  },
  monitor: ({ m, part, motions }, t) => {
    m.drum(0.9, 0.9, 0.16, 0x55696e, t.x, 0, t.z).drum(0.1, 0.1, 2, metal, t.x, 0.1, t.z, 8).box({ w: 2.8, h: 1.8, d: 0.3 }, dark, t.x, 2, t.z).shine({ w: 2.5, h: 1.5, d: 0.06 }, 0x0f3a35, t.x, 2.15, t.z + 0.16);
    const beat = [0, 0, 0.1, 0, -0.15, 0.55, -0.4, 0.05, 0, 0.18, 0, 0];
    beat.forEach((y, i) => { m.shine({ w: 0.2, h: 0.09, d: 0.05 }, 0x8fe39a, t.x - 1.1 + i * 0.2, 2.85 + y, t.z + 0.2); });
    const dot = part((d) => d.shine({ w: 0.18, h: 0.18, d: 0.08 }, 0xffffff, 0, -0.09, 0), t.x, 2.9, t.z + 0.24);
    motions.push((time) => {
      const step = (time * 9) % beat.length;
      dot.position.set(t.x - 1.1 + step * 0.2, 2.9 + (beat[Math.floor(step)] ?? 0), t.z + 0.24);
    });
  },
  records: ({ m }, t) => {
    m.box({ w: t.w, h: t.h, d: 0.2 }, metal, t.x, 0, t.z - 0.6);
    const paints = [0xe7b9c4, 0xa9cbd6, 0xf0e6cf, 0xb7d6bd];
    for (let j = 0; j < 4; j++) {
      m.box({ w: t.w, h: 0.12, d: 1.3 }, metal, t.x, j * 1.1, t.z);
      for (let i = 0; i < 15; i++) if (scatter(i + j * 31) > 0.15) m.box({ w: 0.34, h: 0.6 + scatter(i * 3 + j) * 0.25, d: 0.9 }, paints[(i * 3 + j) % 4] ?? pale, t.x + (i - 7) * 0.45, 0.12 + j * 1.1, t.z);
    }
  },
  train: ({ m, part, motions }, t) => {
    m.box({ w: t.w, h: 0.5, d: 0.5 }, colours.lampAside, t.x, 0, t.z + 1.7);
    m.box({ w: t.w, h: 0.12, d: 0.16 }, metal, t.x, 0, t.z - 0.8).box({ w: t.w, h: 0.12, d: 0.16 }, metal, t.x, 0, t.z + 0.5);
    const train = part((v) => {
      v.box({ w: 8.6, h: 2.6, d: 2.3 }, 0xaab2d6, 0, 0.3, 0).box({ w: 8.6, h: 0.3, d: 2.34 }, 0x56618c, 0, 0.7, 0).box({ w: 8.2, h: 0.24, d: 1.9 }, 0xdfe3f2, 0, 2.9, 0);
      for (const x of [-3.3, -1.1, 1.1, 3.3]) v.shine({ w: 1.4, h: 0.95, d: 2.36 }, 0xffe2a6, x, 1.4, 0);
    }, t.x, 0.1, t.z - 0.15);
    motions.push((time) => { train.position.x = t.x + Math.max(0, Math.sin(time * 0.45) - 0.55) * 1.4 - 0.2; });
  },
  gates: ({ m }, t) => {
    for (let i = 0; i < 5; i++) {
      const x = t.x + (i - 2) * 1.8;
      m.box({ w: 0.5, h: 1.5, d: 2.2 }, 0x7b84ad, x, 0, t.z).shine({ w: 0.3, h: 0.08, d: 0.5 }, i === 3 ? red : 0x8fe39a, x, 1.5, t.z + 0.6);
      if (i < 4) m.box({ w: 0.55, h: 0.7, d: 0.08 }, 0xcfe3ea, x + 0.5, 0.6, t.z).box({ w: 0.55, h: 0.7, d: 0.08 }, 0xcfe3ea, x + 1.3, 0.6, t.z);
    }
  },
  signals: ({ m }, t) => {
    m.drum(0.6, 0.6, 0.2, 0x55696e, t.x, 0, t.z).drum(0.12, 0.12, 3, metal, t.x, 0.2, t.z, 8).box({ w: 1.1, h: 2, d: 0.5 }, dark, t.x, 2.8, t.z).shine({ w: 0.6, h: 0.6, d: 0.1 }, 0x5a2433, t.x, 3.95, t.z + 0.26).shine({ w: 0.6, h: 0.6, d: 0.1 }, 0x8fe39a, t.x, 3.05, t.z + 0.26);
  },
};

const lampRows = 9;
const green = new Color(0x8fe39a);
const blue = new Color(0x7fd0f0);
const alarm = new Color(0xf0567a);
const off = new Color(0x18292e);

/** One room, seen like a doll's house: a wall between it and the eye is not drawn. */
export class Inside {
  readonly scene = new Scene();
  readonly targets: Object3D[] = [];
  /** Light for the hands. It is always there, because a light that is added
   * later makes the phone prepare every surface again. */
  readonly bench = new PointLight(0xfff0d8, 0, 14);
  readonly spots: Record<string, Vector3> = {};
  #built: Built[] = [];
  #motions: Motion[] = [];
  #lamps: InstancedMesh;
  #shaking: Object3D[] = [];
  #accident = new Accident(0.42, 1.2);
  #strikes = new Strikes({ wide: 9, top: room.height, way: { x: 0, from: -3, to: 6 }, door: { w: 3, h: 3 }, room: true });
  #sun = new DirectionalLight(0xffecd0, 1.7);
  #sky = new HemisphereLight(0xe4f2f4, 0x4a6066, 1.9);
  #lit = 1;
  /** What the lamps show, because they change only a few times a second. */
  #blink = "";

  constructor(id: string) {
    const wall = districts[id]?.wall ?? 0xffffff;
    this.scene.background = new Color(0x142c33);
    this.#sun.position.set(-6, 14, 11);
    this.bench.position.set(-1.5, 4.5, 10.4);
    this.scene.add(this.#sun, this.#sky, this.bench);

    const { width, depth, height } = room;
    const shell = new Mesh(new BoxGeometry(width, height, depth), new MeshLambertMaterial({ color: new Color(wall).lerp(new Color(0xffffff), 0.25), side: BackSide }));
    shell.position.y = height / 2;
    // The roof is left away, so that one can look in from above.
    shell.geometry.setIndex(Array.from(shell.geometry.index?.array ?? []).filter((_, i) => Math.floor(i / 6) !== 2));
    this.scene.add(shell);

    const m = new Model();
    m.box({ w: width + 0.6, h: 0.4, d: depth + 0.6 }, 0x35555c, 0, -0.42, 0);
    for (let i = 0; i < 10; i++) for (let j = 0; j < 6; j++) if ((i + j) % 2 === 0) m.box({ w: 2, h: 0.03, d: 2.16 }, 0x4b6d73, -9 + i * 2, -0.02, -5.4 + j * 2.16);
    for (const x of [-5, 5]) m.shine({ w: 5, h: 0.12, d: 0.4 }, 0xfff0cf, x, height - 0.5, -6.1);

    const things = rooms[id]?.things ?? [];
    const part: Work["part"] = (make, x, y, z) => {
      const piece = new Model();
      make(piece);
      const built = piece.build();
      const holder = new Group();
      holder.add(built.group);
      holder.position.set(x, y, z);
      this.#built.push(built);
      this.scene.add(holder);
      return holder;
    };
    for (const t of things) {
      makers[t.id]?.({ m, part, motions: this.#motions, shaking: this.#shaking }, t);
      const target = new Mesh(new BoxGeometry(t.w, t.h, t.d));
      target.visible = false;
      target.position.set(t.x, t.h / 2, t.z);
      target.userData = { kind: "thing", id: t.id };
      this.targets.push(target);
      this.scene.add(target);
      this.spots[t.id] = new Vector3(t.x, t.h + 0.5, t.z);
    }
    const built = m.build();
    this.#built.push(built);
    this.scene.add(built.group);

    // The little lights of the servers.
    const servers = things.find((t) => t.id === "servers");
    this.#lamps = new InstancedMesh(new BoxGeometry(0.13, 0.09, 0.05), new MeshBasicMaterial(), servers ? 5 * lampRows * 5 : 0);
    const matrix = new Matrix4();
    for (let i = 0; servers && i < this.#lamps.count; i++) {
      const [rack, row, column] = [Math.floor(i / (lampRows * 5)), Math.floor(i / 5) % lampRows, i % 5];
      this.#lamps.setMatrixAt(i, matrix.makeTranslation(servers.x + (rack - 2) * 1.78 - 0.48 + column * 0.24, 0.55 + row * 0.4, servers.z + 0.85));
    }
    this.scene.add(this.#lamps);
    if (servers) this.#accident.group.position.set(servers.x + 1.78, servers.h, servers.z);
    this.scene.add(this.#accident.group, this.#strikes.group);
    this.scene.updateMatrixWorld(true);
    this.move(0);
  }

  light(lit: number) {
    this.#lit = lit;
    for (const b of this.#built) b.light(lit);
    this.#sun.intensity = 0.25 + 1.45 * lit;
    this.#sky.intensity = 0.8 + 1.1 * lit;
    this.#sky.color.set(0xe4f2f4).lerp(alarm, (1 - lit) * 0.45);
  }

  strike(attacks: ReadonlyMap<string, number>, time: number) {
    this.#strikes.set(attacks, time);
  }

  move(time: number) {
    if (this.#lit === 1) this.#motions.forEach((f) => { f(time); });
    this.#strikes.move(time);
    this.#accident.move(time, 1 - this.#lit);
    const shake = this.#lit < 0.5 ? Math.sin(time * 47) * 0.035 : 0;
    for (const x of this.#shaking) x.position.y = Math.abs(shake);
    this.#lamps.position.y = Math.abs(shake);
    const beat = Math.floor(time * 3);
    const now = `${String(beat)} ${String(this.#lit < 0.5)}`;
    if (now === this.#blink) return;
    this.#blink = now;
    for (let i = 0; i < this.#lamps.count; i++) {
      const busy = scatter(i * 13 + beat * (scatter(i) > 0.6 ? 1 : 0)) > 0.35;
      // Without power one lamp in each server still warns.
      const colour = this.#lit < 0.5 ? (i % 5 === 0 ? alarm : off) : busy ? (scatter(i + 77) > 0.3 ? green : blue) : off;
      this.#lamps.setColorAt(i, colour);
    }
    if (this.#lamps.instanceColor) this.#lamps.instanceColor.needsUpdate = true;
  }
}
