import { expect, test } from "vitest";

import { eye, near, slide, toward, turn, within, zoom, type Limits, type View } from "./view";

const start: View = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0.5, distance: 100 };
const limits: Limits = { near: 20, far: 150, reach: 50, low: 0.1, high: 1.4 };

test("the eye looks at the middle from its distance", () => {
  const e = eye({ ...start, x: 5, z: 7 });
  expect(Math.hypot(e.x - 5, e.y, e.z - 7)).toBeCloseTo(100);
  expect(e.y).toBeGreaterThan(0);
});

test("the city follows the finger", () => {
  // Pulling it to the right takes the eye to the left.
  expect(eye(turn(start, 50, 0)).x).toBeLessThan(0);
  expect(turn(start, 0, 50).pitch).toBeGreaterThan(start.pitch);
  const s = slide(start, 100, 0, 800);
  expect(s.x).toBeLessThan(0);
  expect(s.z).toBeCloseTo(0);
  expect(slide(start, 0, 100, 800).z).toBeLessThan(0);
  // The same finger from the other side moves the other way.
  expect(slide({ ...start, yaw: Math.PI }, 100, 0, 800).x).toBeGreaterThan(0);
});

test("nobody gets lost, under the ground or through a roof", () => {
  const far = within({ x: 300, y: 0, z: 400, yaw: 0, pitch: -3, distance: 9999 }, limits);
  expect(Math.hypot(far.x, far.z)).toBeCloseTo(50);
  expect(far).toMatchObject({ pitch: 0.1, distance: 150 });
  expect(within(zoom(start, 0.0001), limits).distance).toBe(20);
  expect(within(turn(start, 0, 9999), limits).pitch).toBe(1.4);
});

test("a flight takes the short way round and arrives", () => {
  const goal = { ...start, yaw: 2 * Math.PI - 0.2, x: 30, distance: 40 };
  const first = toward(start, goal, 0.05, 4);
  expect(first.yaw).toBeLessThan(0);
  let v = start;
  for (let i = 0; i < 100; i++) v = toward(v, goal, 0.05, 4);
  expect(near(v, goal)).toBe(true);
  expect(near(start, goal)).toBe(false);
  // A slow phone draws less often and still arrives at the same time.
  const [once, twice] = [toward(start, goal, 0.1, 4), toward(first, goal, 0.05, 4)];
  expect(once.x).toBeCloseTo(twice.x);
});
