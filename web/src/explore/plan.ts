import { districts } from "../city/buildings";

// The map of the city and of its rooms. One unit is about one metre.

export const coast = 72;
export const plotSize = 26;
export const away = 42; // from the middle of the city to the middle of a district

export interface Place {
  id: string;
  /** Seen from the middle of the city. The doors look back at it. */
  angle: number;
  x: number;
  z: number;
}

const ids = Object.keys(districts);
export const places: Place[] = ids.map((id, i) => {
  const angle = (i / ids.length) * 2 * Math.PI;
  return { id, angle, x: Math.sin(angle) * away, z: Math.cos(angle) * away };
});

export const ringRoads = [
  { radius: 15, width: 5 },
  { radius: 60, width: 5 },
] as const;
/** The railway goes round the whole city, for the same reason as the streets. */
export const railway = 66;

/**
 * A street between two districts would tell who needs whom, and most players
 * may not know that. So each has the same street to the middle.
 */
export const streets = places.map(({ angle }) => ({ angle, from: 17, to: away - plotSize / 2, width: 4 }));

export interface Home {
  x: number;
  z: number;
  size: number;
  height: number;
  turn: number;
}

/** Small homes fill the ground between the districts. */
export const homes: Home[] = places.flatMap(({ angle }, p) =>
  [[25, 0], [31, -2.9], [31, 2.9], [37.5, -5.4], [37.5, 0], [37.5, 5.4], [44.5, -7.6], [44.5, -2.6], [44.5, 2.6], [44.5, 7.6], [51.5, -8.4], [51.5, -2.8], [51.5, 2.8], [51.5, 8.4]].map(([out = 0, side = 0], i) => {
    const middle = angle + Math.PI / ids.length;
    const n = (p * 7 + i * 5) % 11;
    return {
      x: Math.sin(middle) * out + Math.cos(middle) * side,
      z: Math.cos(middle) * out - Math.sin(middle) * side,
      size: 3 + (n % 3) * 0.5,
      height: 2.2 + (n % 4) * 1.1,
      turn: middle,
    };
  }),
);

/** The inside of a building. The front, where one comes in, is at +z. */
export const room = { width: 20, depth: 13, height: 6.5 };

export interface Thing {
  id: string;
  /** The middle of the space it takes, and its size. */
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
}

/** The thing in each room that shows its numbers. */
export const monitors: Record<string, string> = { power: "panel", exchange: "board", water: "pumps", hospital: "monitor", metro: "signals" };

const servers: Thing = { id: "servers", x: -5, z: -5, w: 9, d: 2, h: 4.2 };

export const rooms: Record<string, { things: readonly Thing[] }> = {
  power: {
    things: [
      servers,
      { id: "turbine", x: 5, z: -2.8, w: 8.5, d: 4.4, h: 4.6 },
      { id: "batteries", x: -5.5, z: 3, w: 6, d: 3, h: 2.2 },
      { id: "panel", x: 5, z: 3.6, w: 6, d: 2.4, h: 2.6 },
    ],
  },
  exchange: {
    things: [
      servers,
      { id: "board", x: 5, z: -5.8, w: 8.6, d: 1, h: 5.4 },
      { id: "desks", x: -4, z: 2.4, w: 8, d: 5, h: 2 },
      { id: "vault", x: 6, z: 1.6, w: 4.6, d: 3, h: 4.6 },
    ],
  },
  water: {
    things: [
      servers,
      { id: "pumps", x: 5, z: -3, w: 8.4, d: 3.4, h: 3.4 },
      { id: "tank", x: -5.8, z: 2.6, w: 5, d: 5, h: 4.4 },
      { id: "valves", x: 4.6, z: 3.4, w: 7, d: 2, h: 3 },
    ],
  },
  hospital: {
    things: [
      servers,
      { id: "records", x: 5.6, z: -5.4, w: 7, d: 1.6, h: 4.4 },
      { id: "beds", x: -4.6, z: 2.2, w: 8.4, d: 5, h: 1.8 },
      { id: "monitor", x: 5, z: 1.8, w: 3, d: 2, h: 4 },
    ],
  },
  metro: {
    things: [
      servers,
      { id: "train", x: 4.6, z: -3.2, w: 10, d: 3.6, h: 4 },
      { id: "gates", x: -4.6, z: 2.8, w: 8, d: 2.4, h: 2 },
      { id: "signals", x: 6.4, z: 3, w: 2, d: 2, h: 5 },
    ],
  },
};
