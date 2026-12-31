import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Fog,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  BoxGeometry,
  Points,
  PointsMaterial,
  Quaternion,
  Scene,
  SphereGeometry,
  Vector3,
  type Object3D,
} from "three";

import { colours, districts } from "../city/buildings";
import { Drones } from "./drones";
import { Accident } from "./effects";
import { Built, Model, scatter } from "./model";
import { away as middleAway, coast, homes, places, plotSize, railway, ringRoads, streets } from "./plan";
import { Strikes } from "./strikes";

const sky = 0x1d4650;
const road = 0x2b4248;
const line = 0x9fb4b0;

interface Door {
  /** The middle of the doorway, and how wide it is. The front is at +z. */
  x: number;
  z: number;
  w: number;
  h: number;
}

/** Each district in its own space, with the front at +z. */
const buildings: Record<string, { door: Door; top: number; make: (m: Model, wall: number) => void }> = {
  power: {
    door: { x: 0, z: 9, w: 3.4, h: 3.6 },
    top: 18,
    make: (m, wall) => {
      for (const [x, z, h] of [[-6, -5.5, 15], [4.5, -6.5, 13]] as const) {
        m.drum(4.6, 3, h * 0.62, 0xb9c4c4, x, 0, z, 28).drum(3, 3.5, h * 0.38, 0xb9c4c4, x, h * 0.62, z, 28);
        m.drum(3.1, 3.1, 0.2, 0x233238, x, h - 0.1, z, 28);
      }
      m.block({ w: 17, h: 6.4, d: 7 }, wall, 0, 0, 5.4);
      m.vault(17, 2.2, 7, 0x93a4a9, 0, 6.6, 5.4);
      m.drum(0.6, 0.5, 13, 0xc9d6d3, 10.4, 0, -1.5, 12).drum(0.62, 0.6, 1.2, 0xd2526f, 10.4, 11, -1.5, 12);
      for (const z of [-9, 0.6]) m.box({ w: 2, h: 1.8, d: 3 }, 0x596d73, -11, 0, z).drum(0.3, 0.3, 1.2, 0xdfe7e4, -11, 1.8, z - 0.8, 8).drum(0.3, 0.3, 1.2, 0xdfe7e4, -11, 1.8, z + 0.8, 8);
    },
  },
  exchange: {
    door: { x: 0, z: 5.6, w: 3.2, h: 3.6 },
    top: 31,
    make: (m, wall) => {
      m.block({ w: 9, h: 16, d: 9 }, wall, 0, 0, 1);
      m.block({ w: 7, h: 7.6, d: 7 }, 0x5cadb8, 0, 16.3, 1);
      m.box({ w: 4, h: 1.6, d: 4 }, 0xc9d6d3, 0, 24.2, 1).drum(0.16, 0.05, 5, 0xeef4f1, 0, 25.8, 1, 6);
      m.block({ w: 5, h: 12, d: 7 }, 0x3f8894, -8.6, 0, -4);
      m.block({ w: 5.4, h: 15.4, d: 6 }, 0x468f9b, 8.4, 0, -5);
      m.box({ w: 6.4, h: 0.4, d: 2.6 }, 0xeef4f1, 0, 4.2, 6.6);
      for (const x of [-2.8, 2.8]) m.drum(0.22, 0.22, 4.2, 0xeef4f1, x, 0, 7.5, 10);
      m.shine({ w: 8.4, h: 0.9, d: 0.16 }, 0x6fe0c2, 0, 5.3, 5.6);
      m.tree(-9, 7, 3.6).tree(9, 7, 3.2).tree(6.6, 9.6, 2.8);
    },
  },
  water: {
    door: { x: 3, z: 8.4, w: 3.2, h: 3.4 },
    top: 19,
    make: (m, wall) => {
      for (const [x, z] of [[-8.6, -7], [-3.4, -7], [-8.6, -1.8], [-3.4, -1.8]] as const) m.drum(0.35, 0.3, 9.4, 0xc9d6d3, x, 0, z, 8);
      m.drum(0.7, 0.7, 9.4, 0x8fb4cd, -6, 0, -4.4, 10);
      m.drum(3.4, 4.4, 1.4, wall, -6, 9, -4.4, 28).drum(4.4, 4.4, 4, wall, -6, 10.4, -4.4, 28).drum(4.6, 0.3, 2.6, 0x86b9da, -6, 14.4, -4.4, 28);
      m.block({ w: 12, h: 5, d: 7 }, 0x7fa9c4, 3, 0, 4.8);
      for (const [x, z, r] of [[4, -5, 4], [10, -8.4, 2.4]] as const) m.drum(r, r, 1.2, 0xc9d6d3, x, 0, z, 28).drum(r - 0.4, r - 0.4, 0.1, 0x3fa3c8, x, 1.16, z, 28);
      m.box({ w: 0.6, h: 0.3, d: 8 }, 0xeef4f1, 4, 1.4, -5);
      m.roll(0.4, 7, 0x3f7ea6, -4.2, 0.7, 1.4).tree(-9.6, 8.6, 3.2).tree(-6.6, 10, 2.6);
    },
  },
  hospital: {
    door: { x: 0, z: 9.4, w: 3.6, h: 3.4 },
    top: 20,
    make: (m, wall) => {
      m.block({ w: 18, h: 13.4, d: 6.4 }, wall, 0, 0, -4.6);
      m.block({ w: 5.6, h: 9.6, d: 8 }, 0xb9ccca, -7.2, 0, 2.4).block({ w: 5.6, h: 9.6, d: 8 }, 0xb9ccca, 7.2, 0, 2.4);
      m.block({ w: 8, h: 4.6, d: 8 }, 0xcfdcda, 0, 0, 5.4);
      m.drum(3, 3, 0.4, 0x50666b, 4.6, 13.7, -4.6, 28).shine({ w: 0.5, h: 0.06, d: 2.6 }, 0xeef4f1, 3.9, 14.1, -4.6).shine({ w: 0.5, h: 0.06, d: 2.6 }, 0xeef4f1, 5.3, 14.1, -4.6).shine({ w: 1.6, h: 0.06, d: 0.5 }, 0xeef4f1, 4.6, 14.1, -4.6);
      m.box({ w: 4.4, h: 4.4, d: 0.5 }, 0xd2526f, -4, 13.9, -2).shine({ w: 3, h: 1, d: 0.3 }, 0xffffff, -4, 15.6, -1.8).shine({ w: 1, h: 3, d: 0.3 }, 0xffffff, -4, 14.6, -1.8);
      m.box({ w: 2, h: 1.5, d: 3.6 }, 0xeef4f1, 9.4, 0.4, 9.6).shine({ w: 1, h: 0.25, d: 0.4 }, 0xf0567a, 9.4, 1.9, 8.9);
      m.tree(-10, 9.4, 3.2).tree(-7.4, 10.6, 2.6);
    },
  },
  metro: {
    door: { x: -2, z: 7.6, w: 4, h: 3.6 },
    top: 20,
    make: (m, wall) => {
      m.box({ w: 19, h: 3.8, d: 11 }, wall, -2, 0, 2).windows(19, 4, 5.5, -2, 0, 2, 0).windows(11, 4, 9.5, -2, 0, 2, Math.PI / 2).windows(11, 4, 9.5, -2, 0, 2, -Math.PI / 2);
      m.vault(19.6, 4.6, 11.6, 0x9aa2c6, -2, 3.8, 2);
      for (const x of [-9, -5.5, -2, 1.5, 5]) m.vault(0.5, 4.8, 12, 0xc9cfe4, x, 3.8, 2);
      m.block({ w: 5, h: 13.4, d: 5 }, 0x6c75a0, 9, 0, -7.6);
      m.block({ w: 6, h: 8, d: 5 }, 0x7f87b0, -7, 0, -8.4);
      m.box({ w: 0.7, h: 5.4, d: 0.7 }, 0x56618c, 10.6, 0, 9.4).shine({ w: 2.4, h: 2.4, d: 0.5 }, 0xeef4f1, 10.6, 5.2, 9.4).box({ w: 0.2, h: 1, d: 0.1 }, 0x17333a, 10.6, 6.4, 9.7).box({ w: 0.8, h: 0.2, d: 0.1 }, 0x17333a, 10.9, 6.3, 9.7);
    },
  },
};

/** A soft round light, painted once. */
function softDot(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "#fff");
    g.addColorStop(0.25, "#fff8");
    g.addColorStop(1, "#fff0");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new CanvasTexture(c);
}

const points = (at: number[], material: PointsMaterial) => {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(at, 3));
  return new Points(g, material);
};

const flat = (inner: number, outer: number, colour: number, y: number) => {
  const m = new Mesh(ringShape(inner, outer), new MeshLambertMaterial({ color: colour }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = y;
  m.receiveShadow = true;
  return m;
};
function ringShape(inner: number, outer: number) {
  if (inner === 0) return new CircleGeometry(outer, 72);
  const at: number[] = [];
  const spot = (r: number, i: number) => [Math.cos((i / 96) * 2 * Math.PI) * r, Math.sin((i / 96) * 2 * Math.PI) * r, 0];
  for (let i = 0; i < 96; i++) at.push(...spot(inner, i), ...spot(outer, i), ...spot(outer, i + 1), ...spot(inner, i), ...spot(outer, i + 1), ...spot(inner, i + 1));
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(at, 3));
  g.computeVertexNormals();
  return g;
}

interface Rider {
  radius: number;
  /** Radians each second. The sign is the direction. */
  speed: number;
  start: number;
  y: number;
}

const still = new Quaternion();

/** The city under the open sky. */
export class Outside {
  readonly scene = new Scene();
  /** Invisible boxes that catch a tap. */
  readonly targets: Object3D[] = [];
  readonly spots: Record<string, Vector3> = {};
  readonly doorSpots: Record<string, Vector3> = {};
  #built: Record<string, Built> = {};
  #lit: Record<string, number> = {};
  #doors: Record<string, { left: Mesh; right: Mesh; x: number; w: number }> = {};
  #cars: InstancedMesh;
  #carRides: Rider[] = [];
  #train: InstancedMesh;
  #trainRides: Rider[] = [];
  #steam: InstancedMesh;
  #accidents: Record<string, Accident> = {};
  /** When each district came back. */
  #back: Record<string, number> = {};
  #time = 0;
  #strikes: Record<string, Strikes> = {};
  readonly drones = new Drones();
  #beams: Record<string, Mesh> = {};

  constructor() {
    const { scene } = this;
    scene.background = new Color(sky);
    scene.fog = new Fog(sky, 170, 520);
    scene.add(new HemisphereLight(0xbfe0ea, 0x2a4a48, 1.7));
    const moon = new DirectionalLight(0xffe9c4, 2.1);
    moon.position.set(-90, 110, 60);
    moon.castShadow = true;
    moon.shadow.mapSize.set(2048, 2048);
    Object.assign(moon.shadow.camera, { left: -78, right: 78, top: 78, bottom: -78, near: 20, far: 280 });
    moon.shadow.normalBias = 0.25;
    scene.add(moon);

    const dot = softDot();
    this.#sky(dot);
    this.#land(dot);
    for (const place of places) this.#district(place);
    scene.add(this.drones.group);

    this.#cars = new InstancedMesh(new BoxGeometry(1.1, 0.9, 2.2), new MeshLambertMaterial(), 22);
    const paints = [0xeef4f1, 0x7fb6c9, 0xd2526f, 0x9aa2c6, 0x8a9b9f];
    for (let i = 0; i < this.#cars.count; i++) {
      const ring = ringRoads[i % 3 === 0 ? 0 : 1];
      const way = i % 2 === 0 ? 1 : -1;
      this.#carRides.push({ radius: ring.radius + way * 1.2, speed: (way * (5 + (i % 4))) / ring.radius, start: scatter(i + 50) * 2 * Math.PI, y: 0.75 });
      this.#cars.setColorAt(i, new Color(paints[i % paints.length]));
    }
    this.#train = new InstancedMesh(new BoxGeometry(1.8, 2, 6.2), new MeshLambertMaterial({ color: 0xaab2d6 }), 8);
    for (let i = 0; i < 8; i++) this.#trainRides.push({ radius: railway, speed: 0.12, start: (i % 4) * -0.1 + (i < 4 ? 0 : Math.PI), y: 3.6 });
    this.#steam = new InstancedMesh(new IcosahedronGeometry(1, 1), new MeshLambertMaterial({ color: 0xdfeae8, transparent: true, opacity: 0.28, depthWrite: false }), 12);
    for (const m of [this.#cars, this.#train, this.#steam]) {
      m.frustumCulled = false;
      scene.add(m);
    }
    this.move(0);
  }

  #sky(dot: CanvasTexture) {
    const at: number[] = [];
    for (let i = 0; i < 260; i++) {
      const [turn, high] = [scatter(i) * 2 * Math.PI, 0.08 + scatter(i + 900) * 0.9];
      const flatWay = Math.sqrt(1 - high * high);
      at.push(Math.cos(turn) * flatWay * 480, high * 480, Math.sin(turn) * flatWay * 480);
    }
    const stars = points(at, new PointsMaterial({ color: 0xdfeae8, size: 2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.7 }));
    const moon = new Mesh(new SphereGeometry(16, 24, 16), new MeshBasicMaterial({ color: 0xf4e6c0, fog: false }));
    moon.position.set(-250, 170, -330);
    const halo = points([-250, 170, -330], new PointsMaterial({ map: dot, color: 0xf4e6c0, size: 130, transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false, fog: false }));
    this.scene.add(stars, moon, halo);
  }

  #land(dot: CanvasTexture) {
    const sea = new Mesh(new CircleGeometry(560, 48), new MeshLambertMaterial({ color: 0x1f5f70 }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -1.6;
    this.scene.add(sea, flat(0, coast, 0x3d7a70, 0), flat(0, 10, 0x4d8c78, 0.06));
    for (const r of ringRoads) this.scene.add(flat(r.radius - r.width / 2 - 0.6, r.radius + r.width / 2 + 0.6, 0x6d8f8a, 0.04), flat(r.radius - r.width / 2, r.radius + r.width / 2, road, 0.1), flat(r.radius - 0.1, r.radius + 0.1, line, 0.13));

    const m = new Model();
    m.drum(coast + 1.6, coast, 1.7, 0xb9b394, 0, -1.72, 0, 72);
    for (const { angle, from, to, width } of streets) {
      const middle = (from + to) / 2;
      m.box({ w: width, h: 0.12, d: to - from + 1.5 }, road, Math.sin(angle) * middle, 0, Math.cos(angle) * middle, angle);
    }
    for (const h of homes) {
      m.block({ w: h.size, h: h.height, d: h.size }, [0x55858a, 0x4c7a80, 0x638f8c][Math.floor(h.height) % 3] ?? 0x55858a, h.x, 0, h.z, h.turn);
    }
    // A small park in the middle, with a fountain.
    m.drum(3, 3, 0.7, 0xc9d6d3, 0, 0, 0, 28).drum(2.6, 2.6, 0.1, 0x3fa3c8, 0, 0.66, 0, 28).drum(0.4, 0.25, 2.2, 0xc9d6d3, 0, 0.6, 0, 10).drum(0.2, 1, 0.4, 0xc9d6d3, 0, 2.6, 0, 16);
    for (let i = 0; i < 10; i++) m.tree(Math.sin(i * 0.63 + 0.3) * (6.4 + (i % 2) * 1.8), Math.cos(i * 0.63 + 0.3) * (6.4 + (i % 2) * 1.8), 2.8 + (i % 3) * 0.7);
    for (let i = 0; i < 34; i++) {
      const turn = (i / 34) * 2 * Math.PI;
      // The railway stands on posts between the trees of the shore.
      m.tree(Math.sin(turn) * 69.6, Math.cos(turn) * 69.6, 2.4 + (i % 4) * 0.5).box({ w: 0.6, h: 2.3, d: 0.6 }, 0x8fa5a3, Math.sin(turn) * railway, 0, Math.cos(turn) * railway, turn);
    }
    const rail = 72;
    for (let i = 0; i < rail; i++) {
      const turn = (i / rail) * 2 * Math.PI;
      m.box({ w: (2 * Math.PI * railway) / rail + 0.2, h: 0.4, d: 1.7 }, 0x9fb4b0, Math.sin(turn) * railway, 2.2, Math.cos(turn) * railway, turn);
    }
    const lamps: number[] = [];
    for (const r of ringRoads) {
      const count = Math.round(r.radius * 0.7);
      for (let i = 0; i < count; i++) {
        const [turn, out] = [((i + 0.5) / count) * 2 * Math.PI, r.radius + r.width / 2 + 0.4];
        const [x, z] = [Math.sin(turn) * out, Math.cos(turn) * out];
        m.drum(0.08, 0.06, 2.6, 0x17333a, x, 0, z, 5).shine({ w: 0.4, h: 0.22, d: 0.4 }, colours.lamp, x, 2.6, z);
        lamps.push(x, 2.7, z);
      }
    }
    const glow = points(lamps, new PointsMaterial({ map: dot, color: colours.lamp, size: 5, transparent: true, opacity: 0.5, blending: AdditiveBlending, depthWrite: false }));
    this.scene.add(m.build().group, glow);
  }

  #district({ id, x, z, angle }: { id: string; x: number; z: number; angle: number }) {
    const plan = buildings[id];
    if (!plan) return;
    const m = new Model();
    m.box({ w: plotSize, h: 0.3, d: plotSize }, 0x6d8f8a, 0, 0, 0).box({ w: plotSize - 1, h: 0.1, d: plotSize - 1 }, 0x47796f, 0, 0.26, 0);
    const { door } = plan;
    m.box({ w: door.w, h: 0.08, d: plotSize / 2 - door.z }, 0x9fb4b0, door.x, 0.34, (door.z + plotSize / 2) / 2);
    plan.make(m, districts[id]?.wall ?? 0xffffff);
    m.box({ w: door.w + 0.8, h: door.h + 0.4, d: 0.5 }, 0xeef4f1, door.x, 0, door.z - 0.2).shine({ w: door.w, h: door.h, d: 0.3 }, 0xffe2a6, door.x, 0, door.z - 0.04);
    const built = m.build();
    const group = new Group();
    // The front looks to the middle of the city.
    group.position.set(x, 0, z);
    group.rotation.y = angle + Math.PI;
    group.add(built.group);
    const leaf = () => {
      const mesh = new Mesh(new BoxGeometry(door.w / 2, door.h, 0.16), new MeshLambertMaterial({ color: 0x2d5a66 }));
      mesh.position.set(0, door.h / 2, door.z + 0.2);
      group.add(mesh);
      return mesh;
    };
    this.#doors[id] = { left: leaf(), right: leaf(), x: door.x, w: door.w };
    this.open(id, 0);
    const target = (kind: string, w: number, h: number, d: number, tx: number, tz: number) => {
      const mesh = new Mesh(new BoxGeometry(w, h, d));
      mesh.visible = false;
      mesh.position.set(tx, h / 2, tz);
      mesh.userData = { kind, id };
      group.add(mesh);
      this.targets.push(mesh);
    };
    target("place", plotSize, plan.top * 0.7, plotSize - 2, 0, -1);
    target("door", door.w + 1.6, door.h + 1.2, 2.4, door.x, door.z + 0.8);
    const accident = new Accident(1, plan.top * 0.3 + 1.5, { x: door.x, from: door.z + 0.5, to: middleAway - 17 });
    accident.group.position.set(0, plan.top * 0.7, 0);
    this.#accidents[id] = accident;
    const strikes = new Strikes({ wide: plotSize / 2, top: plan.top, way: { x: door.x, from: door.z + 0.5, to: middleAway - 17 }, door, room: false });
    this.#strikes[id] = strikes;
    group.add(strikes.group);
    group.add(accident.group);
    const beam = new Mesh(new CylinderGeometry(3, 11, 44, 28, 1, true), new MeshBasicMaterial({ color: 0xcfeaf5, transparent: true, opacity: 0.13, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false }));
    beam.position.y = 22;
    beam.visible = false;
    this.#beams[id] = beam;
    group.add(beam);
    this.scene.add(group);
    group.updateMatrixWorld(true);
    this.spots[id] = group.localToWorld(new Vector3(0, plan.top, 0));
    this.doorSpots[id] = group.localToWorld(new Vector3(door.x, door.h * 0.55, door.z));
    this.#built[id] = built;
    this.#lit[id] = 1;
  }

  /** From 0, closed, to 1. */
  open(id: string, k: number) {
    const door = this.#doors[id];
    if (!door) return;
    door.left.position.x = door.x - door.w * (0.25 + 0.42 * k);
    door.right.position.x = door.x + door.w * (0.25 + 0.42 * k);
  }

  light(id: string, lit: number) {
    if (lit === 1 && this.#lit[id] !== 1) this.#back[id] = this.#time;
    this.#lit[id] = lit;
    this.#built[id]?.light(lit);
  }

  strike(id: string, attacks: ReadonlyMap<string, number>) {
    this.#strikes[id]?.set(attacks, this.#time);
  }

  /** A light from the sky on each district that somebody calls about. */
  beams(ids: readonly string[]) {
    for (const [id, beam] of Object.entries(this.#beams)) beam.visible = ids.includes(id);
  }

  /** Cars, trains and steam at a moment, in seconds. */
  move(time: number) {
    this.drones.move(time, time - this.#time);
    this.#time = time;
    for (const s of Object.values(this.#strikes)) s.move(time);
    for (const b of Object.values(this.#beams)) b.scale.set(1 + 0.08 * Math.sin(time * 5), 1, 1 + 0.08 * Math.sin(time * 5));
    for (const [id, a] of Object.entries(this.#accidents)) a.move(time, 1 - (this.#lit[id] ?? 1), time - (this.#back[id] ?? -Infinity));
    const at = new Vector3();
    const q = new Quaternion();
    const m = new Matrix4();
    const size = new Vector3(1, 1, 1);
    const ride = (mesh: InstancedMesh, rides: Rider[]) => {
      rides.forEach((r, i) => {
        const turn = r.start + time * r.speed;
        at.set(Math.sin(turn) * r.radius, r.y, Math.cos(turn) * r.radius);
        q.setFromAxisAngle(new Vector3(0, 1, 0), turn + Math.PI / 2);
        mesh.setMatrixAt(i, m.compose(at, q, size));
      });
      mesh.instanceMatrix.needsUpdate = true;
    };
    ride(this.#cars, this.#carRides);
    ride(this.#train, this.#trainRides);
    const power = places.find((p) => p.id === "power");
    for (let i = 0; i < this.#steam.count; i++) {
      const life = (time * 0.12 + i / 6) % 1;
      const second = i % 2 === 1;
      // In the space of the power station, turned like the station itself.
      const [lx, lz] = second ? [4.5, -6.5] : [-6, -5.5];
      const turn = (power?.angle ?? 0) + Math.PI;
      at.set((power?.x ?? 0) + Math.cos(turn) * lx + Math.sin(turn) * lz + life * 3, (second ? 13 : 15) + life * 9, (power?.z ?? 0) - Math.sin(turn) * lx + Math.cos(turn) * lz);
      const wide = (1.4 + life * 2.6) * Math.min(1, (1 - life) * 4) * (this.#lit["power"] ?? 1);
      this.#steam.setMatrixAt(i, m.compose(at, still, size.set(wide, wide * 0.8, wide)));
    }
    this.#steam.instanceMatrix.needsUpdate = true;
  }
}
