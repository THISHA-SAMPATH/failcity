import { expect, test } from "vitest";

import en from "../../../locales/en.json";
import { districts } from "../city/buildings";
import { coast, homes, places, plotSize, ringRoads, room, rooms, streets } from "./plan";

const ids = Object.keys(districts);
const words = en as Record<string, string>;

test("every district has a place, a room and words", () => {
  expect(places.map((p) => p.id).sort()).toEqual([...ids].sort());
  for (const id of ids) {
    expect(words[`about.${id}`], id).toBeTruthy();
    const things = rooms[id]?.things ?? [];
    expect(things.length, id).toBeGreaterThanOrEqual(4);
    expect(new Set(things.map((x) => x.id)).size).toBe(things.length);
    for (const x of things) {
      expect(words[`inside.${x.id}`], x.id).toBeTruthy();
      expect(words[`inside.${x.id}.text`], x.id).toBeTruthy();
      expect(Math.abs(x.x) + x.w / 2, x.id).toBeLessThanOrEqual(room.width / 2);
      expect(Math.abs(x.z) + x.d / 2, x.id).toBeLessThanOrEqual(room.depth / 2);
      expect(x.h, x.id).toBeLessThanOrEqual(room.height);
    }
  }
});

test("things in a room do not stand in each other", () => {
  for (const [id, { things }] of Object.entries(rooms)) {
    things.forEach((a, i) => {
      for (const b of things.slice(i + 1)) {
        const apart = Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.z - b.z) >= (a.d + b.d) / 2;
        expect(apart, `${id}: ${a.id} and ${b.id}`).toBe(true);
      }
    });
  }
});

test("the streets do not tell which district needs which", () => {
  // One street for each district, all alike, and all from the middle.
  expect(streets).toHaveLength(ids.length);
  expect(new Set(streets.map((s) => `${String(s.from)} ${String(s.to)} ${String(s.width)}`)).size).toBe(1);
  streets.forEach((s, i) => { expect(s.angle).toBe(places[i]?.angle); });
  const turns = places.map((p, i) => (((places[(i + 1) % places.length]?.angle ?? 0) - p.angle + 2 * Math.PI) % (2 * Math.PI)));
  for (const turn of turns) expect(turn).toBeCloseTo((2 * Math.PI) / ids.length);
});

test("the words name no other district, attack or tool", () => {
  const names = (kind: string) => Object.entries(words).filter(([k]) => k.startsWith(`${kind}.`) && k.endsWith(".name")).map(([, v]) => v);
  for (const [key, text] of Object.entries(words)) {
    if (!/^(about|inside)\./.test(key)) continue;
    for (const name of [...names("attack"), ...names("tool")]) expect(text, key).not.toContain(name);
    for (const id of ids) {
      if (key !== `about.${id}`) expect(text, key).not.toMatch(new RegExp(`\\b(the )${words[`district.${id}`] ?? id}\\b`, "i"));
    }
  }
});

test("homes stand on land, off the roads and off the plots", () => {
  expect(homes.length).toBeGreaterThan(30);
  for (const h of homes) {
    const r = Math.hypot(h.x, h.z);
    expect(r + h.size).toBeLessThan(coast);
    for (const road of ringRoads) expect(Math.abs(r - road.radius)).toBeGreaterThan(road.width / 2 + h.size * 0.7);
    for (const p of places) {
      const [dx, dz] = [h.x - p.x, h.z - p.z];
      const [along, across] = [dx * Math.sin(p.angle) + dz * Math.cos(p.angle), dx * Math.cos(p.angle) - dz * Math.sin(p.angle)];
      expect(Math.max(Math.abs(along), Math.abs(across))).toBeGreaterThan(plotSize / 2 + h.size * 0.7);
    }
  }
});
