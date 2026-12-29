import { BoxGeometry, Color, Group, Mesh, MeshBasicMaterial } from "three";

import { colours } from "../city/buildings";
import { Model } from "./model";
import { repairs } from "./repair";

const steel = 0x55696e;
const pale = 0xdfe8e5;
const dark = 0x1c3239;
const red = 0xe0526f;
const lamps = 5;
const on = new Color(0x8ff0a0);
const off = new Color(0x3b2029);

/** The thing that a player repairs by hand. It stands before the room. */
export class Rig {
  readonly group = new Group();
  #moving = new Group();
  #lamps: Mesh<BoxGeometry, MeshBasicMaterial>[] = [];
  #kind;

  constructor(tool: string) {
    this.#kind = repairs[tool] ?? "pull";
    const back = new Model().box({ w: 6.4, h: 4.6, d: 0.4 }, steel, 0, 0, 0).box({ w: 6, h: 4.2, d: 0.1 }, 0x3f555b, 0, 0.2, 0.2);
    const part = new Model();
    if (this.#kind === "pull") {
      back.box({ w: 2.2, h: 3.2, d: 0.2 }, dark, 0, 0.45, 0.3).box({ w: 0.4, h: 2.7, d: 0.12 }, 0x0a171b, 0, 0.7, 0.4).roll(0.3, 1.4, pale, 0, 2, 0.55);
      part.box({ w: 0.3, h: 1.5, d: 0.3 }, pale, 0, 0, 0).roll(0.27, 1.6, red, 0, 1.6, 0);
      this.#moving.position.set(0, 2, 0.6);
    } else if (this.#kind === "turn") {
      back.box({ w: 3.4, h: 3.3, d: 0.15 }, dark, 0, 0.4, 0.3);
      part.ring(1.25, 0.16, red, 0, 0, 0).box({ w: 2.4, h: 0.18, d: 0.14 }, red, 0, -0.09, 0).box({ w: 0.18, h: 2.4, d: 0.14 }, red, 0, -1.2, 0).box({ w: 0.5, h: 0.5, d: 0.4 }, pale, 0, -0.25, 0.05).box({ w: 0.36, h: 0.36, d: 0.55 }, colours.lampAside, 0, 1.07, 0.2);
      this.#moving.position.set(0, 2.05, 0.75);
    } else {
      back.box({ w: 3.2, h: 3.3, d: 0.3 }, dark, 1.1, 0.4, 0.3);
      for (const y of [0.65, 2.75]) back.box({ w: 2.7, h: 0.7, d: 0.2 }, 0x35555c, 1.1, y, 0.45).shine({ w: 0.16, h: 0.16, d: 0.06 }, 0x8fe39a, 2.1, y + 0.28, 0.56);
      back.box({ w: 2.8, h: 0.1, d: 0.5 }, pale, 1.1, 1.52, 0.6).box({ w: 2.8, h: 0.1, d: 0.5 }, pale, 1.1, 2.48, 0.6);
      if (tool === "renew-badge") part.box({ w: 1.5, h: 0.8, d: 0.1 }, pale, 0, -0.4, 0).box({ w: 0.4, h: 0.5, d: 0.05 }, 0x3f8894, -0.42, -0.25, 0.06).box({ w: 0.65, h: 0.1, d: 0.05 }, dark, 0.25, 0.08, 0.06).box({ w: 0.65, h: 0.1, d: 0.05 }, dark, 0.25, -0.14, 0.06);
      else part.box({ w: 2.5, h: 0.75, d: 0.4 }, 0x7fb6c9, 0, -0.38, 0).box({ w: 0.9, h: 0.14, d: 0.12 }, pale, -0.4, -0.07, 0.24).shine({ w: 0.16, h: 0.16, d: 0.08 }, 0x8fe39a, 0.95, -0.08, 0.2);
      this.#moving.position.set(0, 2.05, 0.75);
    }
    this.#moving.add(part.build().group);
    this.group.add(back.build().group, this.#moving);
    for (let i = 0; i < lamps; i++) {
      const lamp = new Mesh(new BoxGeometry(0.6, 0.24, 0.1), new MeshBasicMaterial());
      lamp.position.set((i - (lamps - 1) / 2) * 0.85, 4.15, 0.3);
      this.#lamps.push(lamp);
      this.group.add(lamp);
    }
    this.set(0);
  }

  /** How far the repair is, from 0 to 1. */
  set(k: number) {
    if (this.#kind === "pull") this.#moving.rotation.x = 0.45 + k * 2.2;
    else if (this.#kind === "turn") this.#moving.rotation.z = -k * 2.5 * Math.PI;
    else this.#moving.position.x = -2.2 + k * 3.3;
    this.#lamps.forEach((l, i) => l.material.color.copy(k >= (i + 1) / lamps - 0.001 ? on : off));
  }
}
