import { State } from "../gen/failcity/v1/game_pb";
import { colours, districts, rowOf, shade } from "./buildings";
import { Meter } from "./meter";
import { delay, type Lights } from "./scene";
import { camera, corners, faces, type Box, type Camera, type Drum, type Spot, type Vault, type Wall } from "./solid";

const sweep = 700; // ms that darkness or light needs to cross a district
const fade = 180;

interface Pane {
  shape: Path2D;
  lamp: number;
  x: number;
  y: number;
  rank: number;
  light: number;
  goal: number;
  from: number;
  startsAt: number;
}

/** A painted shape. The colour of a wall is a grey that the district tints. */
interface Fill {
  shape: Path2D;
  colour: number;
  layer: "wall" | "ground" | "sign";
}

interface Tower extends Spot {
  width: number;
  height: number;
  wall: number;
  small: boolean;
  /** In the order of painting: what stands in front comes later. */
  parts: (Fill | Pane)[];
  panes: Pane[];
  lit?: number;
  state?: State;
}

// The same city every time, without a seed to pass around.
const scatter = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

const each = (f: (shift: number) => number) => (f(16) << 16) | (f(8) << 8) | f(0);
const mix = (a: number, b: number, k: number) =>
  each((shift) => Math.round(((a >> shift) & 255) * (1 - k) + ((b >> shift) & 255) * k));
const tinted = (a: number, b: number) => each((shift) => Math.round((((a >> shift) & 255) * ((b >> shift) & 255)) / 255));
const css = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

function polygon(points: readonly Spot[]): Path2D {
  const path = new Path2D();
  points.forEach(({ x, y }) => { path.lineTo(x, y); });
  path.closePath();
  return path;
}

function ellipse(at: Spot, rx: number, ry: number): Path2D {
  const path = new Path2D();
  path.ellipse(at.x, at.y, rx, ry, 0, 0, 2 * Math.PI);
  return path;
}

type AddPane = (x: number, y: number, w: number, h: number, slope: number, lamp: number) => void;
type AddWall = (shape: Path2D, colour: number) => void;
interface Step {
  x: number;
  y: number;
}

/** Windows in even rows on a wall. */
function windows(wall: Wall, step: Step, lamp: number, pane: AddPane) {
  const across = Math.floor((wall.width - 1) / step.x);
  const up = Math.floor((wall.height - 3) / step.y);
  const left = (wall.width - across * step.x) / 2 + step.x * 0.18;
  for (let i = 0; i < across; i++) {
    for (let j = 0; j < up; j++) {
      const x = left + i * step.x;
      pane(wall.x + x, wall.y + x * wall.slope + 4 + j * step.y, step.x * 0.64, step.y * 0.62, wall.slope, lamp);
    }
  }
}

function drawBox(add: AddWall, see: Camera, p: Box, step: Step, pane: AddPane) {
  const top = (p.base ?? 0) + p.h;
  const { left, right } = faces(see, p);
  add(polygon(corners(left)), shade.left);
  add(polygon(corners(right)), shade.right);
  add(polygon([see.at(p.x, p.z, top), see.at(p.x + p.w, p.z, top), see.at(p.x + p.w, p.z + p.d, top), see.at(p.x, p.z + p.d, top)]), shade.roof);
  windows(left, step, colours.lamp, pane);
  windows(right, step, colours.lampAside, pane);
}

function drawDrum(add: AddWall, see: Camera, p: Drum, pane: AddPane) {
  const [base, waist, top] = [p.base ?? 0, p.waist ?? 1, p.top ?? 1];
  const [rx, ry] = [p.r * see.a * Math.SQRT2, p.r * see.b * Math.SQRT2];
  // The edge bends through the radius at the foot, in the middle and on top.
  const radius = (k: number) => (1 - k) * (1 - 2 * k) + 4 * k * (1 - k) * waist + k * (2 * k - 1) * top;
  const middle = (k: number) => see.at(p.x, p.z, base + p.h * k);
  const steps = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
  // The part of the outside between two angles, seen from the front.
  const side = (from: number, to: number): Spot[] => [
    ...steps.map((k) => {
      const turn = from + (to - from) * k;
      return { x: middle(0).x + Math.cos(turn) * rx, y: middle(0).y + Math.sin(turn) * ry };
    }),
    ...steps.map((k) => ({ x: middle(k).x + Math.cos(to) * rx * radius(k), y: middle(k).y + Math.sin(to) * ry * radius(k) })),
    ...steps.toReversed().map((k) => ({ x: middle(k).x + Math.cos(from) * rx * radius(k), y: middle(k).y + Math.sin(from) * ry * radius(k) })),
  ];
  const tones = [shade.right, 0xb0b0b0, shade.left, 0xdcdcdc];
  tones.forEach((tone, i) => { add(polygon(side((i * Math.PI) / 4, ((i + 1) * Math.PI) / 4)), tone); });
  const roof = middle(1);
  if (top > 0.1) add(ellipse(roof, rx * top, ry * top), shade.roof);
  if (p.open) add(ellipse(roof, rx * top * 0.8, ry * top * 0.8), shade.inside);
  if (!p.lights) return;
  const height = p.h * see.rise;
  for (const turn of [0.18, 0.32, 0.46, 0.6, 0.74, 0.88]) {
    const wide = rx * 0.27 * Math.sin(turn * Math.PI);
    const slope = (-ry * Math.cos(turn * Math.PI)) / rx;
    pane(roof.x + Math.cos(turn * Math.PI) * rx - wide / 2, roof.y + Math.sin(turn * Math.PI) * ry + height * 0.3, wide, height * 0.4, slope, turn < 0.4 ? colours.lampAside : colours.lamp);
  }
}

function drawVault(add: AddWall, see: Camera, p: Vault, step: Step, pane: AddPane) {
  const base = p.base ?? 0;
  const count = 12;
  const edge = (x: number, i: number) => {
    const turn = (i / count) * Math.PI;
    return see.at(x, p.z + (p.d / 2) * (1 + Math.cos(turn)), base + p.h * Math.sin(turn));
  };
  for (let i = count - 1; i >= 0; i--) {
    const light = Math.round(0xcc + 0x33 * Math.sin(((i + 0.5) / count) * Math.PI));
    add(polygon([edge(p.x, i), edge(p.x, i + 1), edge(p.x + p.w, i + 1), edge(p.x + p.w, i)]), light * 0x10101);
  }
  add(polygon(Array.from({ length: count + 1 }, (_, i) => edge(p.x + p.w, i))), shade.right);
  // One row of windows, as wide as the arch is at their upper edge.
  const width = p.d * see.a * 0.62;
  const start = see.at(p.x + p.w, p.z + p.d * 0.81, base + p.h * 0.62);
  windows({ ...start, width, height: step.y + 3, slope: -see.b / see.a }, step, colours.lampAside, pane);
}

function tree(see: Camera, x: number, z: number): [Path2D, number][] {
  const foot = see.at(x, z, 0);
  const [wide, tall] = [see.a * 0.055, see.a * 0.2];
  const spot = (dx: number, up: number) => ({ x: foot.x + dx, y: foot.y - tall * up });
  return [
    [polygon([spot(-1, 0), spot(1, 0), spot(1, 0.3), spot(-1, 0.3)]), colours.deep],
    [polygon([spot(-wide, 0.25), spot(0, 1), spot(wide, 0.25)]), colours.leaf],
    [polygon([spot(0, 0.2), spot(0, 1), spot(wide, 0.25)]), 0x357059],
  ];
}

/**
 * The land of one district, with the shadows of its buildings. The plots do not
 * touch and nothing joins them: a road would tell who needs whom.
 */
function plot(see: Camera, parts: readonly (Box | Drum | Vault)[]): [Path2D, number][] {
  const flat = (x: number, z: number, w: number, d: number) =>
    polygon([see.at(x, z, 0), see.at(x + w, z, 0), see.at(x + w, z + d, 0), see.at(x, z + d, 0)]);
  const slope = see.b / see.a;
  const out: [Path2D, number][] = [
    [polygon(corners({ ...see.at(0, 1, 0), width: see.a, height: see.deck, slope })), 0x1f4a50],
    [polygon(corners({ ...see.at(1, 1, 0), width: see.a, height: see.deck, slope: -slope })), 0x17383e],
    [flat(0, 0, 1, 1), colours.kerb],
    [flat(0.02, 0.02, 0.96, 0.96), colours.ground],
  ];
  for (const p of parts) {
    if (p.kind === "vault") continue;
    const [x, z, w, d] = p.kind === "drum" ? [p.x, p.z - p.r * 0.7, p.r, p.r * 1.4] : [p.x, p.z, p.w, p.d];
    out.push([flat(x, z, Math.min(0.98 - x, w + p.h * 0.45), d), colours.shadow]);
  }
  return out;
}

/**
 * City draws the districts into the places that the page leaves for them, the
 * elements with data-art. It draws only while something changes.
 */
export class City {
  #canvas = document.createElement("canvas");
  #ctx: CanvasRenderingContext2D;
  #stage: HTMLElement;
  #towers = new Map<string, Tower>();
  #lights: Lights[] = [];
  #frame = 0;
  // More dots than this cost a phone much and show little.
  #dots = Math.min(devicePixelRatio, 2);
  #sizes: ResizeObserver;
  #still = matchMedia("(prefers-reduced-motion: reduce)");
  #meter: Meter | undefined;

  constructor(host: HTMLElement, stage: HTMLElement) {
    const ctx = this.#canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    this.#ctx = ctx;
    this.#stage = stage;
    host.append(this.#canvas);
    this.#sizes = new ResizeObserver(() => {
      this.#lay();
    });
    this.#sizes.observe(stage);
    stage.querySelectorAll("[data-art]").forEach((e) => {
      this.#sizes.observe(e);
    });
    this.#canvas.addEventListener("contextrestored", this.#wake);
    document.addEventListener("visibilitychange", this.#wake);
    if (new URLSearchParams(location.search).has("fps")) {
      this.#meter = new Meter();
    }
  }

  close() {
    cancelAnimationFrame(this.#frame);
    this.#sizes.disconnect();
    document.removeEventListener("visibilitychange", this.#wake);
    this.#meter?.close();
    this.#canvas.remove();
  }

  /** Shows the lights. With a jump there is no wave, because it is old news. */
  show(lights: Lights[], jump: boolean) {
    this.#lights = lights;
    const now = performance.now();
    for (const l of lights) {
      const tower = this.#towers.get(l.id);
      if (tower) this.#light(tower, l, jump || this.#still.matches ? undefined : now);
    }
    this.#wake();
  }

  #wake = () => {
    if (this.#frame === 0 && !document.hidden) {
      this.#frame = requestAnimationFrame(this.#draw);
    }
  };

  #draw = (now: number) => {
    this.#frame = 0;
    const ctx = this.#ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
    let moving = false;
    for (const tower of this.#towers.values()) {
      const more = step(tower, now);
      ctx.setTransform(this.#dots, 0, 0, this.#dots, tower.x * this.#dots, tower.y * this.#dots);
      paint(ctx, tower, more);
      moving ||= more;
    }
    this.#meter?.count(now);
    if (moving || this.#meter) this.#wake();
  };

  /** Follows the page. A clue that appears moves the rows below it. */
  #lay() {
    const stage = this.#stage.getBoundingClientRect();
    const [w, h] = [Math.ceil(stage.width), Math.ceil(stage.height)];
    if (w === 0 || h === 0) return;
    const [across, down] = [Math.round(w * this.#dots), Math.round(h * this.#dots)];
    if (across !== this.#canvas.width || down !== this.#canvas.height) {
      this.#canvas.width = across;
      this.#canvas.height = down;
      this.#canvas.style.width = `${String(w)}px`;
      this.#canvas.style.height = `${String(h)}px`;
    }
    this.#stage.querySelectorAll<HTMLElement>("[data-art]").forEach((e) => {
      const id = e.dataset["art"] ?? "";
      const r = e.getBoundingClientRect();
      let tower = this.#towers.get(id);
      if (!tower || Math.abs(tower.width - r.width) > 1 || Math.abs(tower.height - r.height) > 1) {
        tower = build(id, r.width, r.height);
        this.#towers.set(id, tower);
        const l = this.#lights.find((x) => x.id === id);
        if (l) this.#light(tower, l, undefined);
      }
      // Whole pixels, or the windows would look different after each move.
      tower.x = Math.round(r.x - stage.x);
      tower.y = Math.round(r.y - stage.y);
    });
    this.#wake();
  }

  /** Sets where each window is going, and when. No time means at once. */
  #light(tower: Tower, l: Lights, now: number | undefined) {
    if (tower.lit === l.lit && tower.state === l.state) return;
    tower.lit = l.lit;
    tower.state = l.state;
    const order = this.#order(tower, l);
    // The brightest share stays lit, whatever the windows' places are.
    const ranked = [...tower.panes].sort((a, b) => a.rank - b.rank);
    ranked.forEach((p, i) => {
      const goal = i < Math.round(l.lit * ranked.length) ? 1 : 0;
      if (now === undefined) {
        p.light = p.from = p.goal = goal;
        p.startsAt = -Infinity;
      } else if (goal !== p.goal) {
        p.from = p.light;
        p.goal = goal;
        p.startsAt = now + order(p) * sweep;
      }
    });
  }

  /** From 0 to 1: which window changes first. */
  #order(tower: Tower, l: Lights): (p: Pane) => number {
    const cause = this.#towers.get(l.from[0] ?? "");
    if (!cause) return (p) => scatter(p.rank * 991);
    return (p) => delay(cause, tower, p, tower);
  }
}

function build(id: string, width: number, height: number): Tower {
  const plan = districts[id];
  // A row in the list on a phone has no room for a plot of land.
  const small = height < 60;
  const tower: Tower = { x: 0, y: 0, width, height, wall: plan?.wall ?? 0xffffff, small, parts: [], panes: [] };
  if (!plan) return tower;
  const see = camera(width, height);
  const add = (layer: Fill["layer"]) => (shape: Path2D, colour: number) => { tower.parts.push({ shape, colour, layer }); };
  if (!small) {
    for (const [shape, colour] of plot(see, plan.parts.filter((p) => !p.base))) add("ground")(shape, colour);
  }
  const seed = Object.keys(districts).indexOf(id) * 1009;
  const pane: AddPane = (x, y, w, h, slope, lamp) => {
    const shape = polygon(corners({ x, y, width: w, height: h, slope }));
    const p = { shape, lamp, x, y, rank: scatter(seed + tower.panes.length), light: 0, goal: 0, from: 0, startsAt: 0 };
    tower.panes.push(p);
    tower.parts.push(p);
  };
  const step = small ? { x: 5, y: 6 } : { x: Math.max(5, Math.min(10, width / 20)), y: Math.max(8, Math.min(13, height / 14)) };
  // One part after the other, so that a wall also covers windows behind it.
  for (const p of small ? rowOf(id) : plan.parts) {
    if (p.kind === "box") drawBox(add("wall"), see, p, step, pane);
    else if (p.kind === "drum") drawDrum(add("wall"), see, p, pane);
    else drawVault(add("wall"), see, p, step, pane);
  }
  if (small) return tower;
  const sign = add("sign");
  for (const [x, z] of plan.trees) for (const [shape, colour] of tree(see, x, z)) sign(shape, colour);
  for (const points of plan.sign?.(see) ?? []) {
    // The dark copy beside it is the thickness of the sign.
    sign(polygon(points.map((q) => ({ x: q.x + 2, y: q.y - 1 }))), 0x8fa5a3);
    sign(polygon(points), colours.paper);
  }
  return tower;
}

/** Moves one district on. True while there is more to come. */
function step(tower: Tower, now: number): boolean {
  let moving = false;
  for (const p of tower.panes) {
    if (p.light === p.goal) continue;
    const k = Math.min(1, Math.max(0, (now - p.startsAt) / fade));
    p.light = k === 1 ? p.goal : p.from + (p.goal - p.from) * k;
    moving ||= p.light !== p.goal;
  }
  return moving;
}

function paint(ctx: CanvasRenderingContext2D, tower: Tower, moving: boolean) {
  const { width, height } = tower;
  const lit = tower.panes.reduce((sum, p) => sum + p.light, 0) / Math.max(1, tower.panes.length);
  if (!tower.small && lit > 0) {
    ctx.save();
    ctx.translate(width / 2, height * 0.6);
    ctx.scale(width * 0.7, height * 0.55);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, `${css(colours.lamp)}ff`);
    glow.addColorStop(1, `${css(colours.lamp)}00`);
    ctx.globalAlpha = lit * 0.16;
    ctx.fillStyle = glow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  const wall = mix(colours.dark, tower.wall, Math.min(1, lit * 4));
  const ground = mix(0x9aa8a8, 0xffffff, lit);
  ctx.lineWidth = 0.6;
  for (const p of tower.parts) {
    if ("light" in p) {
      ctx.fillStyle = css(mix(colours.deep, p.lamp, p.light));
      ctx.fill(p.shape);
      continue;
    }
    const colour = css(p.layer === "sign" ? p.colour : tinted(p.colour, p.layer === "wall" ? wall : ground));
    ctx.fillStyle = colour;
    ctx.fill(p.shape);
    if (p.layer === "wall") {
      // Closes the hairlines between two faces.
      ctx.strokeStyle = colour;
      ctx.stroke(p.shape);
    }
  }
  if (tower.small || tower.state !== State.DOWN || moving) return;
  const [cx, cy, r] = [width / 2, height * 0.6, Math.min(18, width * 0.14)];
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  for (const [away, colour] of [[2.5, colours.deep], [0, colours.breaker]] as const) {
    ctx.strokeStyle = css(colour);
    ctx.beginPath();
    ctx.moveTo(cx - r + away, cy - r + away);
    ctx.lineTo(cx + r + away, cy + r + away);
    ctx.moveTo(cx + r + away, cy - r + away);
    ctx.lineTo(cx - r + away, cy + r + away);
    ctx.stroke();
  }
}
