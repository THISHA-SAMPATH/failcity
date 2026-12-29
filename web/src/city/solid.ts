// Solid shapes seen from above one corner. There is no perspective, so a wall is
// a leaning rectangle and a window on it is a picture that leans the same way.
// That gives depth without a 3D library.

/**
 * A place on a district's plot. x runs down to the right and z down to the
 * left, both from 0 to 1. Heights are shares of the free height above it.
 */
interface Placed {
  x: number;
  z: number;
  h: number;
  /** How high it begins. */
  base?: number;
}
export type Box = Placed & { kind: "box"; w: number; d: number };
/** A round roof along x. */
export type Vault = Placed & { kind: "vault"; w: number; d: number };
/** Round, with x and z in its middle. */
export type Drum = Placed & {
  kind: "drum";
  r: number;
  /** The radius in the middle and at the top, as shares of r. */
  waist?: number;
  top?: number;
  /** An open top, as cooling towers have. */
  open?: boolean;
  lights?: boolean;
};
export type Part = Box | Vault | Drum;

export interface Spot {
  x: number;
  y: number;
}

export interface Camera {
  at: (x: number, z: number, up: number) => Spot;
  /** Pixels to the side and down for one whole plot. */
  a: number;
  b: number;
  rise: number;
  deck: number;
}

export function camera(width: number, height: number): Camera {
  const deck = Math.max(3, height * 0.045);
  const a = width / 2;
  const b = Math.min(a * 0.42, height * 0.15);
  const rise = height - deck - 2 * b;
  return { a, b, rise, deck, at: (x, z, up) => ({ x: a + (x - z) * a, y: rise * (1 - up) + (x + z) * b }) };
}

/** A wall from its upper left corner. The slope is how far it drops per pixel. */
export interface Wall extends Spot {
  width: number;
  height: number;
  slope: number;
}

export function faces(see: Camera, p: Box): { left: Wall; right: Wall } {
  const top = (p.base ?? 0) + p.h;
  const slope = see.b / see.a;
  const height = p.h * see.rise;
  return {
    left: { ...see.at(p.x, p.z + p.d, top), width: p.w * see.a, height, slope },
    right: { ...see.at(p.x + p.w, p.z + p.d, top), width: p.d * see.a, height, slope: -slope },
  };
}

export const corners = (w: Wall): Spot[] => [
  { x: w.x, y: w.y },
  { x: w.x + w.width, y: w.y + w.width * w.slope },
  { x: w.x + w.width, y: w.y + w.width * w.slope + w.height },
  { x: w.x, y: w.y + w.height },
];
