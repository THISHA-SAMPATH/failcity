// The page forbids code made from text, which PixiJS would otherwise use.
import "pixi.js/unsafe-eval";
import { Container, Graphics, Sprite, Texture, Ticker, WebGLRenderer } from "pixi.js";

import { State } from "../gen/failcity/v1/game_pb";
import { colours, extraWindows, shapes } from "./buildings";
import { delay, type Lights } from "./scene";

const sweep = 700; // ms that darkness or light needs to cross a district
const fade = 180;

interface Pane {
  sprite: Sprite;
  x: number;
  y: number;
  rank: number;
  light: number;
  goal: number;
  from: number;
  startsAt: number;
}

interface Tower {
  box: Container;
  width: number;
  height: number;
  body?: Graphics;
  out?: Graphics;
  glow?: Sprite;
  panes: Pane[];
  lit?: number;
  state?: State;
}

// The same city every time, without a seed to pass around.
const scatter = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};

const mix = (a: number, b: number, k: number) => {
  const part = (shift: number) => Math.round(((a >> shift) & 255) * (1 - k) + ((b >> shift) & 255) * k) << shift;
  return part(16) | part(8) | part(0);
};

function softLight(): Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return Texture.from(c);
}

/**
 * City draws the districts into the places that the page leaves for them, the
 * elements with data-art. It draws only while something changes.
 */
export class City {
  #renderer: WebGLRenderer;
  #stage: HTMLElement;
  #root = new Container();
  #towers = new Map<string, Tower>();
  #lights: Lights[] = [];
  #glow = softLight();
  #frame = 0;
  #sizes: ResizeObserver;
  #still = matchMedia("(prefers-reduced-motion: reduce)");
  #meter: Meter | undefined;

  private constructor(host: HTMLElement, stage: HTMLElement, renderer: WebGLRenderer) {
    this.#stage = stage;
    this.#renderer = renderer;
    host.append(renderer.canvas);
    this.#sizes = new ResizeObserver(() => {
      this.#lay();
    });
    this.#sizes.observe(stage);
    stage.querySelectorAll("[data-art]").forEach((e) => {
      this.#sizes.observe(e);
    });
    renderer.canvas.addEventListener("webglcontextrestored", this.#wake);
    document.addEventListener("visibilitychange", this.#wake);
    if (new URLSearchParams(location.search).has("fps")) {
      this.#meter = new Meter();
    }
  }

  static async open(host: HTMLElement, stage: HTMLElement): Promise<City> {
    // PixiJS would wake up for every frame to tidy its memory, which costs
    // battery and is not needed for a city this small.
    Ticker.system.autoStart = false;
    Ticker.system.stop();
    const renderer = new WebGLRenderer();
    await renderer.init({
      width: 1,
      height: 1,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      // More dots than this cost a phone much and show little.
      resolution: Math.min(devicePixelRatio, 2),
      skipExtensionImports: true,
    });
    return new City(host, stage, renderer);
  }

  close() {
    cancelAnimationFrame(this.#frame);
    this.#sizes.disconnect();
    document.removeEventListener("visibilitychange", this.#wake);
    this.#meter?.close();
    this.#root.destroy({ children: true });
    this.#glow.destroy(true);
    this.#renderer.destroy({ removeView: true });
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
    let moving = false;
    for (const tower of this.#towers.values()) {
      moving = this.#step(tower, now) || moving;
    }
    this.#renderer.render(this.#root);
    this.#meter?.count(now);
    if (moving || this.#meter) this.#wake();
  };

  /** Follows the page. A clue that appears moves the rows below it. */
  #lay() {
    const stage = this.#stage.getBoundingClientRect();
    const [w, h] = [Math.ceil(stage.width), Math.ceil(stage.height)];
    if (w === 0 || h === 0) return;
    if (w !== this.#renderer.screen.width || h !== this.#renderer.screen.height) {
      this.#renderer.resize(w, h);
    }
    this.#stage.querySelectorAll<HTMLElement>("[data-art]").forEach((e) => {
      const id = e.dataset["art"] ?? "";
      const r = e.getBoundingClientRect();
      let tower = this.#towers.get(id);
      if (!tower || Math.abs(tower.width - r.width) > 1 || Math.abs(tower.height - r.height) > 1) {
        tower?.box.destroy({ children: true });
        tower = this.#build(id, r.width, r.height);
        this.#towers.set(id, tower);
        this.#root.addChild(tower.box);
        const l = this.#lights.find((x) => x.id === id);
        if (l) this.#light(tower, l, undefined);
      }
      tower.box.position.set(r.x - stage.x, r.y - stage.y);
    });
    this.#wake();
  }

  #build(id: string, width: number, height: number): Tower {
    const tower: Tower = { box: new Container(), width, height, panes: [] };
    const seed = Object.keys(shapes).indexOf(id) * 1009;
    const pane = (x: number, y: number, w: number, h: number) => {
      const sprite = new Sprite(Texture.WHITE);
      sprite.position.set(Math.round(x), Math.round(y));
      sprite.setSize(w, h);
      sprite.tint = colours.deep;
      tower.box.addChild(sprite);
      const rank = scatter(seed + tower.panes.length);
      tower.panes.push({ sprite, x, y, rank, light: 0, goal: 0, from: 0, startsAt: 0 });
    };
    const grid = (x: number, y: number, w: number, h: number, stepX: number, stepY: number) => {
      const across = Math.max(1, Math.floor((w - 4) / stepX));
      const up = Math.max(1, Math.floor((h - 6) / stepY));
      const left = x + (w - across * stepX) / 2 + stepX * 0.2;
      for (let i = 0; i < across; i++) {
        for (let j = 0; j < up; j++) {
          pane(left + i * stepX, y + 6 + j * stepY, stepX * 0.6, stepY * 0.62);
        }
      }
    };

    const shape = shapes[id];
    if (height < 60 || !shape) {
      // A row in the list on a phone: the same lights, without the walls.
      grid(0, (height - 23) / 2 - 6, width, 34, (width - 4) / 8, 14);
    } else {
      const glow = new Sprite(this.#glow);
      glow.position.set(-width * 0.2, height * 0.05);
      glow.setSize(width * 1.4, height * 1.1);
      glow.tint = colours.lamp;
      const body = new Graphics();
      shape.body?.(body, width, height);
      for (const [x, w, h] of shape.blocks) body.rect(x * width, height * (1 - h), w * width, height * h).fill(0xffffff);
      tower.box.addChild(glow, body);
      tower.glow = glow;
      tower.body = body;
      const [stepX, stepY] = [Math.max(6, Math.min(12, width / 15)), Math.max(8, Math.min(15, height / 14))];
      for (const [x, w, h] of shape.blocks) grid(x * width, height * (1 - h), w * width, height * h, stepX, stepY);
      for (const [x, y, w, h] of extraWindows[id] ?? []) grid(x * width, y * height, w * width, h * height, stepX, stepY);
      const sign = new Graphics();
      shape.sign?.(sign, width, height);
      const out = new Graphics();
      const [cx, cy, r] = [width / 2, height * 0.62, Math.min(18, width * 0.14)];
      out.moveTo(cx - r, cy - r).lineTo(cx + r, cy + r).moveTo(cx + r, cy - r).lineTo(cx - r, cy + r);
      out.stroke({ width: 6, color: colours.breaker, cap: "round" });
      tower.out = out;
      tower.box.addChild(sign, out);
    }
    return tower;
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
    return (p) => delay(cause.box, tower.box, p, tower);
  }

  /** Moves one district on. True while there is more to come. */
  #step(tower: Tower, now: number): boolean {
    let moving = false;
    let sum = 0;
    for (const p of tower.panes) {
      if (p.light !== p.goal) {
        const k = Math.min(1, Math.max(0, (now - p.startsAt) / fade));
        p.light = p.from + (p.goal - p.from) * k;
        moving ||= p.light !== p.goal;
      }
      p.sprite.tint = mix(colours.deep, colours.lamp, p.light);
      sum += p.light;
    }
    const lit = tower.panes.length > 0 ? sum / tower.panes.length : 0;
    if (tower.body) tower.body.tint = mix(colours.dark, colours.concrete, Math.min(1, lit * 4));
    if (tower.glow) tower.glow.alpha = lit * 0.16;
    if (tower.out) tower.out.visible = tower.state === State.DOWN && !moving;
    return moving;
  }
}

/** Shows how smooth the drawing is, for a page opened with ?fps. */
class Meter {
  #text = document.createElement("output");
  #times: number[] = [];

  constructor() {
    this.#text.className = "fps";
    document.body.append(this.#text);
  }

  count(now: number) {
    this.#times.push(now);
    const first = this.#times[0] ?? now;
    if (now - first < 1000) return;
    const gaps = this.#times.slice(1).map((t, i) => t - (this.#times[i] ?? t));
    this.#text.textContent = `${String(Math.round((gaps.length * 1000) / (now - first)))} fps, slowest ${String(Math.round(Math.max(...gaps)))} ms`;
    this.#times = [now];
  }

  close() {
    this.#text.remove();
  }
}
