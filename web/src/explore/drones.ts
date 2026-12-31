import { AdditiveBlending, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, Vector3, type Object3D } from "three";

import { Model } from "./model";

const count = 2;

/** The computer Keepers: small blue helicopters with a light. */
export class Drones {
  readonly group = new Group();
  #all: { body: Group; rotor: Object3D; beam: Mesh; goal: Vector3; busy: boolean }[] = [];

  constructor() {
    for (let i = 0; i < count; i++) {
      const body = new Group();
      const rotor = new Model().box({ w: 6.4, h: 0.16, d: 0.5 }, 0xeaf4f6, 0, 0, 0).box({ w: 0.5, h: 0.16, d: 6.4 }, 0xeaf4f6, 0, 0, 0).build().group;
      rotor.position.y = 1.9;
      const hull = new Model()
        .box({ w: 2.2, h: 1.7, d: 3.4 }, 0x6fc3f0, 0, -0.2, 0)
        .shine({ w: 1.8, h: 0.8, d: 0.2 }, 0xfff3cf, 0, 0.4, 1.7)
        .box({ w: 0.5, h: 0.5, d: 3.2 }, 0x4b9fcb, 0, 0.5, -3)
        .box({ w: 0.25, h: 1.5, d: 0.8 }, 0x6fc3f0, 0, 0.6, -4.3)
        .drum(0.2, 0.2, 0.6, 0x1c3239, 0, 1.4, 0, 8)
        .build().group;
      const beam = new Mesh(new CylinderGeometry(0.5, 4, 12, 20, 1, true), new MeshBasicMaterial({ color: 0x8fd6ff, transparent: true, opacity: 0.3, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }));
      beam.position.y = -6;
      body.add(hull, rotor, beam);
      body.visible = false;
      this.group.add(body);
      this.#all.push({ body, rotor, beam, goal: new Vector3(), busy: false });
    }
  }

  /** Where each one should be. Those without a place are not there. A new one starts at home. */
  aim(goals: readonly { spot: Vector3; busy: boolean }[], at_once: boolean, home?: Vector3) {
    this.#all.forEach((d, i) => {
      const g = goals[i];
      if (g && (!d.body.visible || at_once)) d.body.position.copy(at_once ? g.spot : (home ?? g.spot));
      d.body.visible = g !== undefined;
      d.busy = g?.busy ?? false;
      d.beam.visible = d.busy;
      if (g) d.goal.copy(g.spot);
    });
  }

  size(by: number) {
    for (const d of this.#all) d.body.scale.setScalar(by);
  }

  move(time: number, seconds: number) {
    this.#all.forEach(({ body, rotor, goal, beam }, i) => {
      if (!body.visible) return;
      const way = goal.clone().sub(body.position);
      if (way.length() > 1) body.rotation.y = Math.atan2(way.x, way.z);
      body.position.addScaledVector(way, 1 - Math.exp(-seconds * 1.5));
      rotor.rotation.y = time * 17;
      beam.scale.setScalar(1 + 0.08 * Math.sin(time * 5 + i));
    });
  }
}
