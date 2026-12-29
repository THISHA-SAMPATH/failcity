import { State, type View } from "../gen/failcity/v1/game_pb";

export interface Lights {
  id: string;
  state: State;
  /** The share of windows with light. */
  lit: number;
  /** Neighbours that took it down. Empty for players who may not know them. */
  from: string[];
}

export type Seen = Pick<View, "districts" | "links">;

const share: Record<State, number> = {
  [State.UNSPECIFIED]: 1,
  [State.WORKING]: 1,
  [State.SLOW]: 0.45,
  [State.DOWN]: 0,
};

/**
 * What the buildings show. The way that darkness spreads would tell which
 * district needs which, so it is only taken from the links in the player's own
 * view. Most roles have none.
 */
export function lightsOf(view: Seen): Lights[] {
  const districts = view.districts?.items ?? [];
  const down = new Set(districts.filter((d) => d.state === State.DOWN).map((d) => d.id));
  return districts.map((d) => ({
    id: d.id,
    state: d.state,
    lit: share[d.state],
    from: view.links?.items.filter((l) => l.district === d.id && down.has(l.need)).map((l) => l.need) ?? [],
  }));
}

interface Spot {
  x: number;
  y: number;
}

/**
 * From 0 to 1: how late a window changes when the change comes from another
 * district. On a phone that district is above or below, not beside.
 */
export function delay(cause: Spot, here: Spot, window: Spot, size: { width: number; height: number }): number {
  const [dx, dy] = [here.x - cause.x, here.y - cause.y];
  if (Math.abs(dy) > Math.abs(dx)) return (dy > 0 ? window.y : size.height - window.y) / size.height;
  return (dx > 0 ? window.x : size.width - window.x) / size.width;
}

const longGap = 30; // ticks

/**
 * True when the new view does not follow from the old one: the first view, one
 * after a lost connection, or another match. Its changes are old news.
 */
export function isJump(old: Pick<View, "tick"> | undefined, now: Pick<View, "tick">): boolean {
  const gap = (now.tick ?? 0) - (old?.tick ?? -Infinity);
  return gap < 0 || gap > longGap;
}
