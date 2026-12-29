import type { Camera, Part, Spot } from "./solid";

export const colours = {
  dark: 0x1d3f48,
  deep: 0x10262c,
  lamp: 0xffc44d,
  /** The same lamps in the wall that is turned away. */
  lampAside: 0xf0b142,
  paper: 0xeef4f1,
  breaker: 0xf0567a,
  ground: 0x34696c,
  kerb: 0x4d8583,
  shadow: 0x234c52,
  leaf: 0x4f9a78,
};

/** Greys that the colour of a district is laid over. */
export const shade = { roof: 0xffffff, left: 0xcccccc, right: 0x969696, inside: 0x505050 };

export interface District {
  wall: number;
  /** From back to front, because what is drawn later covers what was before. */
  parts: readonly Part[];
  trees: readonly (readonly [x: number, z: number])[];
  /** Signs keep their colour when the district is dark. */
  sign?: (see: Camera) => Spot[][];
  /** Heights of the three small buildings in a phone's list. */
  row: readonly [number, number, number];
}

const box = (x: number, z: number, w: number, d: number, h: number, base = 0): Part => ({ kind: "box", x, z, w, d, h, base });

/** A flat sign that leans like the left wall, from shares of its size. */
const plate = (see: Camera, at: Spot, size: number, points: readonly (readonly [number, number])[]) =>
  points.map(([x, y]) => ({ x: at.x + x * size, y: at.y + y * size + x * size * (see.b / see.a) }));

export const districts: Record<string, District> = {
  power: {
    wall: 0x7d8f96,
    parts: [
      { kind: "drum", x: 0.27, z: 0.32, r: 0.21, h: 0.7, waist: 0.62, top: 0.7, open: true },
      { kind: "drum", x: 0.69, z: 0.26, r: 0.19, h: 0.56, waist: 0.62, top: 0.7, open: true },
      box(0.08, 0.64, 0.5, 0.28, 0.34),
      box(0.68, 0.58, 0.24, 0.34, 0.46),
    ],
    trees: [],
    row: [0.6, 1, 0.8],
  },
  exchange: {
    wall: 0x4c97a3,
    parts: [
      box(0.28, 0.28, 0.36, 0.36, 0.84),
      box(0.06, 0.7, 0.34, 0.24, 0.42),
      box(0.7, 0.06, 0.24, 0.36, 0.54),
      box(0.7, 0.62, 0.24, 0.3, 0.2),
    ],
    trees: [[0.52, 0.88]],
    sign: (see) => {
      const at = see.at(0.46, 0.46, 0.84);
      const tall = see.rise * 0.14;
      const arrow = [[-0.08, 0], [-0.08, -0.7], [-0.34, -0.6], [0, -1], [0.34, -0.6], [0.08, -0.7], [0.08, 0]] as const;
      return [arrow.map(([x, y]) => ({ x: at.x + x * tall, y: at.y + y * tall }))];
    },
    row: [0.8, 1, 0.6],
  },
  water: {
    wall: 0x5c95bd,
    parts: [
      box(0.06, 0.1, 0.24, 0.3, 0.34),
      ...[[0.36, 0.36], [0.6, 0.36], [0.36, 0.6], [0.6, 0.6]].map(([x = 0, z = 0]) => box(x, z, 0.05, 0.05, 0.44)),
      { kind: "drum", x: 0.505, z: 0.505, r: 0.21, base: 0.44, h: 0.26, lights: true },
      { kind: "drum", x: 0.505, z: 0.505, r: 0.23, base: 0.7, h: 0.16, waist: 0.5, top: 0.02 },
      box(0.06, 0.74, 0.36, 0.2, 0.28),
      box(0.76, 0.1, 0.18, 0.36, 0.42),
      { kind: "drum", x: 0.8, z: 0.78, r: 0.15, h: 0.05, open: true },
    ],
    trees: [],
    row: [0.6, 0.8, 1],
  },
  hospital: {
    wall: 0xa9bfbd,
    parts: [
      box(0.16, 0.14, 0.52, 0.34, 0.74),
      box(0.06, 0.56, 0.4, 0.36, 0.38),
      box(0.74, 0.08, 0.2, 0.44, 0.5),
      box(0.56, 0.66, 0.3, 0.2, 0.14),
    ],
    trees: [[0.92, 0.66], [0.92, 0.88]],
    sign: (see) => {
      const at = see.at(0.42, 0.48, 0.88);
      const [o, i] = [0.5, 0.17];
      const cross = [[-i, -o], [i, -o], [i, -i], [o, -i], [o, i], [i, i], [i, o], [-i, o], [-i, i], [-o, i], [-o, -i], [-i, -i]] as const;
      return [plate(see, at, Math.min(24, see.a * 0.34), cross)];
    },
    row: [1, 0.8, 0.8],
  },
  metro: {
    wall: 0x7b84ad,
    parts: [
      box(0.08, 0.08, 0.26, 0.26, 0.44),
      box(0.72, 0.06, 0.22, 0.28, 0.7),
      box(0.08, 0.42, 0.8, 0.44, 0.24),
      { kind: "vault", x: 0.06, z: 0.4, w: 0.84, d: 0.48, base: 0.24, h: 0.2 },
    ],
    trees: [],
    row: [0.6, 0.6, 1],
  },
};

/**
 * The small buildings of a phone's list, from left to right. They stand on the
 * line through the two side corners, so none hides another.
 */
export function rowOf(id: string): Part[] {
  return (districts[id]?.row ?? []).map((h, i) => {
    const middle = (i * 2 + 1) / 6;
    return box(middle - 0.2, 1 - middle - 0.105, 0.4, 0.21, h);
  });
}
