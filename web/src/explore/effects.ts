import { Color, Group, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, OctahedronGeometry, Quaternion, Vector3 } from "three";

import { colours } from "../city/buildings";
import { scatter } from "./model";

const still = new Quaternion();
const at = new Vector3();
const size = new Vector3();
const m = new Matrix4();
const homeFor = 5; // seconds that people walk back

const put = (mesh: InstancedMesh, i: number, x: number, y: number, z: number, s: number) => {
  mesh.setMatrixAt(i, m.compose(at.set(x, y, z), still, size.setScalar(Math.max(0.0001, s))));
};

/** Where people walk: from the door, straight on along the street. */
export interface Way {
  x: number;
  from: number;
  to: number;
}

/** Smoke, sparks and a red lamp over something broken, and people who leave it. */
export class Accident {
  readonly group = new Group();
  #smoke = new InstancedMesh(new IcosahedronGeometry(1, 1), new MeshLambertMaterial({ color: 0x9aa6a8, transparent: true, opacity: 0.42, depthWrite: false }), 9);
  #sparks = new InstancedMesh(new OctahedronGeometry(0.2), new MeshBasicMaterial({ color: 0xffe08a }), 18);
  #lamp = new Mesh(new IcosahedronGeometry(0.75, 2), new MeshBasicMaterial({ color: new Color(0xff5470) }));
  #people: InstancedMesh | undefined;
  #way: Way | undefined;
  #scale: number;
  #top: number;

  /** The group belongs where the smoke begins. The lamp hangs some way above. */
  constructor(scale: number, top: number, way?: Way) {
    this.#scale = scale;
    this.#top = top;
    this.#lamp.scale.setScalar(scale);
    this.#lamp.position.y = top;
    this.group.add(this.#smoke, this.#sparks, this.#lamp);
    if (way) {
      this.#way = way;
      this.#people = new InstancedMesh(new IcosahedronGeometry(0.42, 1), new MeshBasicMaterial({ color: colours.lamp }), 44);
      this.group.add(this.#people);
    }
    // They move, so where they were at first says nothing.
    for (const x of this.group.children) x.frustumCulled = false;
    this.group.visible = false;
  }

  /** How bad it is goes from 0 to 1. The time since it was mended brings people home. */
  move(time: number, bad: number, mended = Infinity) {
    const home = bad === 0 && mended < homeFor;
    this.group.visible = bad > 0 || home;
    if (!this.group.visible) return;
    const s = this.#scale;
    for (let i = 0; i < this.#smoke.count; i++) {
      const life = (time * 0.22 + i / this.#smoke.count) % 1;
      put(this.#smoke, i, (scatter(i) - 0.5) * 4 * s + life * 3 * s, life * 9 * s, (scatter(i + 40) - 0.5) * 3 * s, (0.9 + life * 2.4) * Math.min(1, (1 - life) * 3) * bad * s);
    }
    for (let i = 0; i < this.#sparks.count; i++) {
      const beat = time * 1.1 + scatter(i + 90);
      const [life, round] = [beat % 1, Math.floor(beat)];
      const turn = scatter(i * 3 + round) * 2 * Math.PI;
      const far = (1 + scatter(i * 5 + round) * 3) * life * s;
      put(this.#sparks, i, Math.cos(turn) * far, (5 * life - 7 * life * life) * s, Math.sin(turn) * far, (1 - life) * bad * s);
    }
    this.#lamp.scale.setScalar(Math.max(0.0001, bad * s * (0.8 + 0.35 * Math.sin(time * 6))));
    this.#lamp.position.y = this.#top;
    for (const x of [this.#smoke, this.#sparks]) x.instanceMatrix.needsUpdate = true;

    const [people, way] = [this.#people, this.#way];
    if (!people || !way) return;
    for (let i = 0; i < people.count; i++) {
      const life = (time * (home ? 0.22 : 0.09) + scatter(i + 7)) % 1;
      const along = home ? 1 - life : life;
      const seen = Math.min(1, along * 12, (1 - along) * 6) * (home ? Math.min(1, homeFor - mended) : Math.min(1, bad * 2.5));
      put(people, i, way.x + (scatter(i * 3) - 0.5) * 3, -this.group.position.y + 0.9 + Math.abs(Math.sin(time * 7 + i)) * 0.25, -this.group.position.z + way.from + along * (way.to - way.from), seen);
    }
    people.instanceMatrix.needsUpdate = true;
  }
}
