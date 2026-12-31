import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  TorusGeometry,
  Vector3,
  type Object3D,
} from "three";

import { scatter } from "./model";

/** The space that an attack fills: a district, or a room of it. */
export interface Stage {
  /** From the middle to the side. */
  wide: number;
  top: number;
  /** Where people come in. */
  way: { x: number; from: number; to: number };
  door: { w: number; h: number };
  room: boolean;
}

const at = new Vector3();
const size = new Vector3();
const turned = new Quaternion();
const m = new Matrix4();
const paint = new Color();
const leakFills = 14; // seconds

const put = (mesh: InstancedMesh, i: number, x: number, y: number, z: number, w: number, h = w, d = w, turn = 0) => {
  turned.setFromEuler(new Euler(turn * 0.7, turn, 0));
  mesh.setMatrixAt(i, m.compose(at.set(x, y, z), turned, size.set(Math.max(1e-4, w), Math.max(1e-4, h), Math.max(1e-4, d))));
  mesh.instanceMatrix.needsUpdate = true;
};
const many = (shape: BufferGeometry, material: Material, count: number) => {
  const mesh = new InstancedMesh(shape, material, count);
  // They move, so where they were at first says nothing.
  mesh.frustumCulled = false;
  return mesh;
};
const glow = (color: number) => new MeshBasicMaterial({ color });
const mist = (color: number, opacity: number) => new MeshLambertMaterial({ color, transparent: true, opacity, depthWrite: false });

/** Moves a look. The time runs since the attack, and k goes from 0 to 1 as it comes. */
type Look = (time: number, k: number) => void;

/** Each attack can be told from the others without a word. */
const looks: Record<string, (s: Stage, add: (o: Object3D) => void) => Look> = {
  "pull-the-plug": (s, add) => {
    const bolt = many(new BoxGeometry(1, 1, 1), glow(0xffe066), 3);
    add(bolt);
    return (time, k) => {
      const on = time % 1.1 < 0.5 && time % 0.16 < 0.1 ? k : 0;
      const h = s.top * 0.16 + 0.8;
      for (let i = 0; i < 3; i++) put(bolt, i, (i % 2 ? 0.35 : -0.35) * h, s.top * 0.75 + h * (2.4 - i), s.wide * 0.4, 0.3 * h * on, 1.3 * h * on, 0.3 * h * on, i % 2 ? 0.6 : -0.6);
    };
  },
  "rush-hour": (s, add) => {
    const crowd = many(new IcosahedronGeometry(s.room ? 0.3 : 0.45, 1), glow(0xe8f4ff), 90);
    add(crowd);
    return (time, k) => {
      for (let i = 0; i < crowd.count; i++) {
        const life = (time * 0.16 + scatter(i + 7)) % 1;
        const side = (scatter(i * 3) - 0.5) * (s.room ? 14 : 3 + life * 1.5);
        put(crowd, i, s.way.x + side, 0.8 + Math.abs(Math.sin(time * 9 + i)) * 0.4, s.way.to + life * (s.way.from - s.way.to), k * Math.min(1, life * 8, (1 - life) * 8 + 0.3));
      }
    };
  },
  "bad-update": (s, add) => {
    const bits = many(new BoxGeometry(1, 1, 1), new MeshBasicMaterial(), 26);
    add(bits);
    const paints = [0xff4fd8, 0x4ff0ff, 0xffffff, 0xff5470];
    return (time, k) => {
      const beat = Math.floor(time * 7);
      for (let i = 0; i < bits.count; i++) {
        const r = (n: number) => scatter(i * 7 + n + beat * 13);
        const front = r(1) > 0.5;
        const [a, b] = [(r(2) - 0.5) * s.wide * 1.5, s.wide * (0.62 + r(3) * 0.1)];
        put(bits, i, front ? a : b * (r(5) > 0.5 ? 1 : -1), 0.6 + r(4) * s.top * 0.75, front ? b : a, (front ? 0.6 + r(6) * 3.4 : 0.15) * k, (0.25 + r(8) * 0.7) * k, (front ? 0.15 : 0.6 + r(6) * 3.4) * k);
        bits.setColorAt(i, paint.set(paints[Math.floor(r(9) * 4)] ?? 0xffffff));
      }
      if (bits.instanceColor) bits.instanceColor.needsUpdate = true;
    };
  },
  "slow-leak": (s, add) => {
    const slime = new Mesh(s.room ? new BoxGeometry(19.8, 1, 12.8) : new CylinderGeometry(1, 1.06, 1, 40), new MeshLambertMaterial({ color: 0x9be36a, transparent: true, opacity: s.room ? 0.62 : 0.9 }));
    const drops = many(new IcosahedronGeometry(1, 1), new MeshLambertMaterial({ color: 0x9be36a }), 10);
    add(slime);
    add(drops);
    return (time, k) => {
      const full = Math.min(1, time / leakFills) * k;
      const high = s.room ? 0.05 + full * 2.4 : 0.5;
      if (s.room) slime.scale.set(1, high, 1);
      else slime.scale.set(3 + full * (s.wide - 0.5), high, 3 + full * (s.wide - 0.5));
      slime.position.y = high / 2 + 0.05;
      slime.visible = k > 0.02;
      for (let i = 0; i < drops.count; i++) {
        const life = (time * 0.35 + scatter(i)) % 1;
        const turn = scatter(i + 30) * 2 * Math.PI;
        const out = (s.room ? 4 : s.wide * 0.6) * scatter(i + 60) + (s.room ? 0 : 3);
        put(drops, i, Math.cos(turn) * out, high + (s.room ? 1.2 : 3.5) * Math.sin(life * Math.PI), Math.sin(turn) * out, (s.room ? 0.22 : 0.6) * (1 - life * 0.5) * k);
      }
    };
  },
  "empty-shelves": (s, add) => {
    const crates = many(new BoxGeometry(1, 1, 1), new MeshLambertMaterial({ color: 0xe0b073 }), 20);
    add(crates);
    return (time, k) => {
      for (let i = 0; i < crates.count; i++) {
        const life = (time * 0.4 + i / crates.count) % 1;
        const turn = scatter(i * 3 + 5) * 2 * Math.PI;
        const out = (0.35 + life * 0.75) * s.wide * (s.room ? 0.7 : 1);
        const high = s.top * 0.7 * (1 - life) + Math.sin(life * Math.PI) * s.top * 0.5 + 0.5;
        put(crates, i, Math.cos(turn) * out, high, Math.sin(turn) * out, (s.room ? 0.55 : 1.5) * k * Math.min(1, (1 - life) * 6), undefined, undefined, time * 3 + i);
      }
    };
  },
  "expired-badge": (s, add) => {
    const bars = new Group();
    const [w, h] = [s.door.w * 1.7, s.door.h * 1.15];
    for (const way of [-1, 1]) {
      const bar = new Mesh(new BoxGeometry(Math.hypot(w, h), 0.8, 0.5), glow(0xff4460));
      bar.rotation.z = way * Math.atan2(h, w);
      bars.add(bar);
    }
    const ring = new Mesh(new TorusGeometry(Math.hypot(w, h) / 2 + 0.4, 0.35, 8, 36), glow(0xff4460));
    bars.add(ring);
    bars.position.set(s.way.x, h / 2 + 0.5, s.way.from + 1);
    add(bars);
    return (time, k) => { bars.scale.setScalar(Math.max(1e-4, k * (1 + 0.08 * Math.sin(time * 6)))); };
  },
  echo: (s, add) => {
    const rings = Array.from({ length: 5 }, () => {
      const ring = new Mesh(new TorusGeometry(1, 0.035, 6, 48), new MeshBasicMaterial({ color: 0xc79bff, transparent: true }));
      ring.rotation.x = Math.PI / 2;
      add(ring);
      return ring;
    });
    return (time, k) => {
      rings.forEach((ring, i) => {
        const life = (time * 0.45 + i / rings.length) % 1;
        ring.scale.setScalar(Math.max(1e-4, k * (1 + life * s.wide * 1.35)));
        ring.position.y = s.top * 0.45;
        ring.material.opacity = Math.min(1, (1 - life) * 1.6);
      });
    };
  },
  // Both road attacks show on the district's own street. Each district has the
  // same one, so they do not tell which neighbour it is about.
  "slow-road": (s, add) => {
    const cars = many(new BoxGeometry(1, 1, 1), new MeshLambertMaterial(), 7);
    const lamps = many(new BoxGeometry(1, 1, 1), glow(0xff3b30), 14);
    add(cars);
    add(lamps);
    const paints = [0xf08a3c, 0xe8b04a, 0xd96c3a];
    for (let i = 0; i < cars.count; i++) cars.setColorAt(i, paint.set(paints[i % 3] ?? 0xf08a3c));
    return (time, k) => {
      const long = s.way.to - s.way.from;
      for (let i = 0; i < cars.count; i++) {
        // They creep, stop and creep again.
        const life = (i / cars.count + (time - Math.sin(time * 1.6) * 0.5) * 0.012) % 1;
        const [x, z] = [s.way.x + (i % 2 ? 0.95 : -0.95), s.way.from + life * long];
        put(cars, i, x, 1.1, z, 1.7 * k, 1.5 * k, 2.6 * k);
        for (const side of [0, 1]) put(lamps, i * 2 + side, x + (side ? 0.55 : -0.55), 1.2, z + 1.4, 0.4 * k, 0.35 * k, 0.2 * k);
      }
    };
  },
  "cut-the-cable": (s, add) => {
    const cable = many(new BoxGeometry(1, 1, 1), new MeshLambertMaterial({ color: 0xf2c14e, emissive: 0x6b4a10 }), 24);
    const sparks = many(new IcosahedronGeometry(1, 0), glow(0x9fe8ff), 26);
    add(cable);
    add(sparks);
    return (time, k) => {
      const [middle, high] = [(s.way.from + s.way.to) / 2, s.room ? 3 : 7];
      const half = Math.abs(s.way.to - s.way.from) / 2;
      for (let i = 0; i < cable.count; i++) {
        // Two ends that hang down where the cable is cut.
        const way = i % 2 ? 1 : -1;
        const near = 1 - Math.floor(i / 2) / (cable.count / 2 - 1);
        const swing = Math.sin(time * 2 + way) * near * 0.5;
        put(cable, i, s.way.x + swing, high - near * near * (high - 1.2), middle + way * (0.7 + (1 - near) * half), (s.room ? 0.22 : 0.5) * k, (s.room ? 0.24 + near * 0.3 : 0.5 + near * 0.8) * k, (half / 9) * k);
      }
      for (let i = 0; i < sparks.count; i++) {
        const beat = time * 1.6 + scatter(i + 3);
        const [life, round] = [beat % 1, Math.floor(beat)];
        const turn = scatter(i * 3 + round) * 2 * Math.PI;
        const out = life * (1 + scatter(i * 5 + round) * 3);
        put(sparks, i, s.way.x + Math.cos(turn) * out, 1.4 + 6 * life - 7 * life * life, middle + Math.sin(turn) * out, 0.32 * (1 - life) * k);
      }
    };
  },
  fog: (s, add) => {
    const cloud = many(new IcosahedronGeometry(1, 2), mist(0xe3edf0, 0.5), 34);
    add(cloud);
    return (time, k) => {
      for (let i = 0; i < cloud.count; i++) {
        const turn = scatter(i + 11) * 2 * Math.PI + time * 0.12 * (i % 2 ? 1 : -1);
        const out = Math.sqrt(scatter(i + 200)) * s.wide * 0.9;
        put(cloud, i, Math.cos(turn) * out, scatter(i + 400) * s.top * 0.85, Math.sin(turn) * out, k * s.wide * (0.28 + scatter(i) * 0.22), k * s.wide * (0.2 + scatter(i) * 0.14));
      }
    };
  },
};

/** The attacks that have a look. */
export const drawn: readonly string[] = Object.keys(looks);

interface Shown {
  group: Group;
  look: Look;
  since: number;
  gone: number;
}

const come = 0.8; // seconds

/** All attacks on one district, or on its room. */
export class Strikes {
  readonly group = new Group();
  #stage: Stage;
  #shown = new Map<string, Shown>();

  constructor(stage: Stage) {
    this.#stage = stage;
  }

  /** The time of an attack may lie back, for a room that is entered later. */
  set(attacks: ReadonlyMap<string, number>, time: number) {
    for (const [id, since] of attacks) {
      const make = looks[id];
      if (!make) continue;
      const old = this.#shown.get(id);
      if (old?.gone === Infinity) continue;
      const group = old?.group ?? new Group();
      const look = old?.look ?? make(this.#stage, (o) => group.add(o));
      this.group.add(group);
      this.#shown.set(id, { group, look, since, gone: Infinity });
    }
    for (const [id, s] of this.#shown) if (s.gone === Infinity && !attacks.has(id)) s.gone = time;
  }

  move(time: number) {
    for (const s of this.#shown.values()) {
      const k = Math.min(1, (time - s.since) / come) * Math.max(0, Math.min(1, 1 - (time - s.gone) / come));
      s.group.visible = k > 0;
      if (k > 0) s.look(time - s.since, k);
    }
  }
}
