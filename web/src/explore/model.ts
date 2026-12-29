import {
  BoxGeometry,
  BufferAttribute,
  Color,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { colours } from "../city/buildings";

// The same city every time, without a seed to pass around.
export const scatter = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

const up = new Vector3(0, 1, 0);
const one = new Vector3(1, 1, 1);

interface Size {
  w: number;
  h: number;
  d: number;
}

/**
 * Collects simple shapes and joins them, because a phone draws one big shape
 * much faster than a hundred small ones.
 */
export class Model {
  #solid: BufferGeometry[] = [];
  #bright: BufferGeometry[] = [];
  #windows: Matrix4[] = [];
  #heights: number[] = [];

  #add(to: BufferGeometry[], g: BufferGeometry, colour: number, x: number, y: number, z: number, turn = 0) {
    const shape = g.index ? g.toNonIndexed() : g;
    shape.deleteAttribute("uv");
    shape.rotateY(turn).translate(x, y, z);
    const c = new Color(colour);
    const paint = new Float32Array(shape.getAttribute("position").count * 3);
    for (let i = 0; i < paint.length; i += 3) paint.set([c.r, c.g, c.b], i);
    shape.setAttribute("color", new BufferAttribute(paint, 3));
    to.push(shape);
    if (shape !== g) g.dispose();
  }

  /** A box that stands on y. */
  box({ w, h, d }: Size, colour: number, x: number, y: number, z: number, turn = 0): this {
    this.#add(this.#solid, new BoxGeometry(w, h, d), colour, x, y + h / 2, z, turn);
    return this;
  }

  /** Round, standing on y. */
  drum(foot: number, top: number, h: number, colour: number, x: number, y: number, z: number, sides = 20): this {
    this.#add(this.#solid, new CylinderGeometry(top, foot, h, sides), colour, x, y + h / 2, z);
    return this;
  }

  /** Round, lying along x, with its middle at y. */
  roll(r: number, w: number, colour: number, x: number, y: number, z: number, turn = 0): this {
    this.#add(this.#solid, new CylinderGeometry(r, r, w, 20).rotateZ(Math.PI / 2), colour, x, y, z, turn);
    return this;
  }

  ring(r: number, thick: number, colour: number, x: number, y: number, z: number): this {
    this.#add(this.#solid, new TorusGeometry(r, thick, 8, 24), colour, x, y, z);
    return this;
  }

  /** A round roof along x that stands on y. */
  vault(w: number, h: number, d: number, colour: number, x: number, y: number, z: number): this {
    const g = new CylinderGeometry(1, 1, w, 24, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, h, d / 2);
    this.#add(this.#solid, g, colour, x, y, z);
    return this;
  }

  tree(x: number, z: number, h: number): this {
    this.drum(0.18, 0.14, h * 0.35, 0x4a3b32, x, 0, z, 6);
    this.#add(this.#solid, new IcosahedronGeometry(h * 0.32, 1).scale(1, 1.25, 1), 0x4f9a78, x, h * 0.68, z);
    return this;
  }

  /** Something with its own light, a screen or a sign. */
  shine({ w, h, d }: Size, colour: number, x: number, y: number, z: number, turn = 0): this {
    this.#add(this.#bright, new BoxGeometry(w, h, d), colour, x, y + h / 2, z, turn);
    return this;
  }

  /** A house block with windows on its four walls. */
  block(size: Size, colour: number, x: number, y: number, z: number, turn = 0): this {
    this.box(size, colour, x, y, z, turn);
    this.box({ w: size.w + 0.3, h: 0.35, d: size.d + 0.3 }, 0xc9d6d3, x, y + size.h, z, turn);
    for (const [side, wide, deep] of [[0, size.w, size.d], [1, size.d, size.w], [2, size.w, size.d], [3, size.d, size.w]] as const) {
      this.windows(wide, size.h, deep / 2, x, y, z, turn + (side * Math.PI) / 2);
    }
    return this;
  }

  /** Windows on a wall that is some way out from a middle. */
  windows(wide: number, high: number, out: number, x: number, y: number, z: number, turn: number): this {
    const [across, rows] = [Math.floor((wide - 0.4) / 1.5), Math.floor((high - 0.6) / 1.9)];
    const q = new Quaternion().setFromAxisAngle(up, turn);
    for (let i = 0; i < across; i++) {
      for (let j = 0; j < rows; j++) {
        const at = new Vector3((i - (across - 1) / 2) * 1.5, 1.35 + j * 1.9, out + 0.04).applyQuaternion(q);
        this.#heights.push(at.y + y);
        this.#windows.push(new Matrix4().compose(at.add(new Vector3(x, y, z)), q, one));
      }
    }
    return this;
  }

  build(): Built {
    const group = new Group();
    const join = (all: BufferGeometry[]) => {
      const g = mergeGeometries(all);
      all.forEach((x) => { x.dispose(); });
      return g;
    };
    const wall = new MeshLambertMaterial({ vertexColors: true });
    const bright = new MeshBasicMaterial({ vertexColors: true });
    if (this.#solid.length > 0) {
      const mesh = new Mesh(join(this.#solid), wall);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (this.#bright.length > 0) group.add(new Mesh(join(this.#bright), bright));
    let panes: InstancedMesh | undefined;
    if (this.#windows.length > 0) {
      panes = new InstancedMesh(new PlaneGeometry(0.95, 1.2), new MeshBasicMaterial(), this.#windows.length);
      this.#windows.forEach((m, i) => panes?.setMatrixAt(i, m));
      group.add(panes);
    }
    return new Built(group, wall, bright, panes, this.#heights);
  }
}

const lamp = new Color(colours.lamp);
const deep = new Color(colours.deep);
const night = new Color(0x4a5a5e);
const white = new Color(0xffffff);

/** A finished model, whose light can go out. */
export class Built {
  readonly group: Group;
  #wall: MeshLambertMaterial;
  #bright: MeshBasicMaterial;
  #panes: InstancedMesh | undefined;
  /** When each window goes on. The light climbs from floor to floor. */
  #turns: number[];
  #lit = -1;

  constructor(group: Group, wall: MeshLambertMaterial, bright: MeshBasicMaterial, panes: InstancedMesh | undefined, heights: readonly number[]) {
    this.group = group;
    this.#wall = wall;
    this.#bright = bright;
    this.#panes = panes;
    const top = Math.max(1, ...heights);
    this.#turns = heights.map((h, i) => (h / top) * 0.8 + scatter(i * 7 + 1) * 0.19);
    this.light(1);
  }

  /** From 0, dark, to 1. The windows go out from the roof down. */
  light(lit: number) {
    if (lit === this.#lit) return;
    this.#lit = lit;
    this.#wall.color.lerpColors(night, white, lit);
    this.#bright.color.setScalar(0.12 + 0.88 * lit);
    const panes = this.#panes;
    if (!panes) return;
    const c = new Color();
    for (let i = 0; i < panes.count; i++) {
      // A few rooms are always empty, which looks more like a city.
      const on = scatter(i + 3) > 0.12 && (this.#turns[i] ?? 0) < lit;
      panes.setColorAt(i, on ? c.copy(lamp).multiplyScalar(0.8 + 0.2 * scatter(i)) : deep);
    }
    if (panes.instanceColor) panes.instanceColor.needsUpdate = true;
  }
}
