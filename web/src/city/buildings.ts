import type { Graphics } from "pixi.js";

export const colours = {
  concrete: 0x2c6470,
  behind: 0x245560,
  dark: 0x17333a,
  deep: 0x10262c,
  lamp: 0xffc44d,
  paper: 0xeef4f1,
  breaker: 0xf0567a,
};

/** A box in shares of the drawing: x, width and height. All stand on the ground. */
type Block = readonly [x: number, width: number, height: number];

interface Shape {
  blocks: readonly Block[];
  /** What makes it recognisable, painted in white so that it can be tinted. */
  body?: (g: Graphics, w: number, h: number) => void;
  /** Signs keep their colour when the district is dark. */
  sign?: (g: Graphics, w: number, h: number) => void;
}

const cross = (g: Graphics, x: number, y: number, r: number) => {
  g.rect(x - r / 3, y - r, (r / 3) * 2, r * 2).rect(x - r, y - r / 3, r * 2, (r / 3) * 2).fill(colours.paper);
};

/** The five districts, cut out of flat paper. */
export const shapes: Record<string, Shape> = {
  power: {
    blocks: [[0.02, 0.36, 0.4], [0.74, 0.22, 0.5]],
    body: (g, w, h) => {
      for (const [x, top] of [[0.42, 0.28], [0.59, 0.4]] as const) {
        g.poly([x * w, h, (x + 0.025) * w, top * h, (x + 0.105) * w, top * h, (x + 0.13) * w, h]).fill(0xffffff);
      }
    },
  },
  exchange: {
    blocks: [[0.03, 0.26, 0.48], [0.32, 0.36, 0.8], [0.71, 0.24, 0.54]],
    sign: (g, w, h) => {
      const x = w * 0.5;
      g.moveTo(x, h * 0.2).lineTo(x, h * 0.05).moveTo(x - 6, h * 0.05 + 8).lineTo(x, h * 0.05).lineTo(x + 6, h * 0.05 + 8);
      g.stroke({ width: 2, color: colours.paper, alpha: 0.6 });
    },
  },
  water: {
    blocks: [[0.02, 0.3, 0.36], [0.72, 0.25, 0.46]],
    body: (g, w, h) => {
      const top = h * 0.24;
      g.roundRect(w * 0.34, top, w * 0.35, h * 0.24, 6).poly([w * 0.34, top + 4, w * 0.515, top - h * 0.08, w * 0.69, top + 4]).fill(0xffffff);
      for (const x of [0.38, 0.5, 0.62]) g.rect(w * x, top + h * 0.2, w * 0.03, h * 0.56).fill(0xffffff);
      g.rect(w * 0.38, h * 0.7, w * 0.27, 3).fill(0xffffff);
    },
  },
  hospital: {
    blocks: [[0.02, 0.38, 0.62], [0.44, 0.28, 0.74], [0.76, 0.2, 0.52]],
    sign: (g, w, h) => {
      cross(g, w * 0.58, h * 0.16, Math.min(10, w * 0.08));
    },
  },
  metro: {
    blocks: [[0.74, 0.22, 0.6]],
    body: (g, w, h) => {
      // A station hall with a round roof.
      g.moveTo(w * 0.02, h).lineTo(w * 0.02, h * 0.72).quadraticCurveTo(w * 0.36, h * 0.36, w * 0.7, h * 0.72).lineTo(w * 0.7, h).fill(0xffffff);
    },
  },
};

/** Windows on parts that are not boxes: x, y, width and height in shares. */
export const extraWindows: Record<string, readonly (readonly [number, number, number, number])[]> = {
  water: [[0.38, 0.28, 0.27, 0.16]],
  metro: [[0.08, 0.7, 0.56, 0.26]],
};
