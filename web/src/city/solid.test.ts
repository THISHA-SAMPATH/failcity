import { expect, test } from "vitest";

import { districts, rowOf } from "./buildings";
import { camera, faces, type Box } from "./solid";

const boxes = (id: string) => (districts[id]?.parts ?? []).filter((p): p is Box => p.kind === "box");

test("the camera looks down from the front corner", () => {
  const see = camera(200, 180);
  const [front, back, left, right] = [see.at(1, 1, 0), see.at(0, 0, 0), see.at(0, 1, 0), see.at(1, 0, 0)];
  expect(front.y).toBeGreaterThan(back.y);
  expect(left.x).toBeLessThan(right.x);
  expect(see.at(1, 1, 0.5).y).toBeLessThan(front.y);
  expect(front.x).toBeCloseTo(100);
});

test("the two walls of a box meet in its front edge", () => {
  const see = camera(200, 180);
  const { left, right } = faces(see, { kind: "box", x: 0.2, z: 0.3, w: 0.4, d: 0.3, h: 0.5 });
  expect(left.x + left.width).toBeCloseTo(right.x);
  expect(left.y + left.width * left.slope).toBeCloseTo(right.y);
  expect(left.slope).toBeGreaterThan(0);
  expect(right.slope).toBe(-left.slope);
});

// The page gives a district between 60 and 230 pixels in width.
for (const [width, height] of [[62, 136], [140, 136], [216, 176]] as const) {
  test(`every building stands inside a place of ${String(width)} by ${String(height)}`, () => {
    const see = camera(width, height);
    for (const [id, { parts }] of Object.entries(districts)) {
      for (const p of parts) {
        const [w, d] = p.kind === "drum" ? [p.r, p.r] : [p.w, p.d];
        const [x, z] = p.kind === "drum" ? [p.x - p.r, p.z - p.r] : [p.x, p.z];
        const size = p.kind === "drum" ? 2 : 1;
        const top = (p.base ?? 0) + p.h;
        expect(Math.min(x, z), id).toBeGreaterThanOrEqual(0);
        expect(Math.max(x + w * size, z + d * size), id).toBeLessThanOrEqual(1);
        expect(see.at(x, z, top).y, id).toBeGreaterThanOrEqual(0);
      }
    }
  });
}

test("what stands in front is drawn later", () => {
  for (const id of Object.keys(districts)) {
    const all = boxes(id);
    all.forEach((a, i) => {
      for (const b of all.slice(i + 1)) {
        const aIsInFront = a.x >= b.x + b.w || a.z >= b.z + b.d || (a.base ?? 0) >= (b.base ?? 0) + b.h;
        const bIsInFront = b.x >= a.x + a.w || b.z >= a.z + a.d || (b.base ?? 0) >= (a.base ?? 0) + a.h;
        expect(bIsInFront || !aIsInFront, `${id} ${String(i)}`).toBe(true);
      }
    });
  }
});

test("each row on a phone has its own small buildings", () => {
  const rows = Object.keys(districts).map((id) => JSON.stringify(rowOf(id)));
  expect(new Set(rows).size).toBe(5);
});
