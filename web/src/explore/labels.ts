/** A label on the page. The point is the middle of its lower edge. */
export interface Label {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Room {
  w: number;
  /** Labels stay below this line, and above the other one. */
  top: number;
  bottom: number;
}

const gap = 4;
const covers = (a: Label, b: Label) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 && a.y > b.y - b.h && b.y > a.y - a.h;

/** Moves labels that would cover each other. They end up from the front to the back. */
export function arrange(labels: Label[], { w, top, bottom }: Room) {
  for (const l of labels) {
    l.x = Math.min(w - l.w / 2 - gap, Math.max(l.w / 2 + gap, l.x));
    l.y = Math.min(bottom, l.y);
  }
  labels.sort((a, b) => b.y - a.y);
  labels.forEach((l, i) => {
    const front = labels.slice(0, i);
    // One that would cover another goes above it.
    for (const o of front) {
      const beside = Math.abs(l.x - o.x) >= (l.w + o.w) / 2;
      if (!beside && l.y > o.y - o.h - gap) l.y = o.y - o.h - gap;
    }
    if (l.y < top + l.h) {
      l.y = top + l.h;
      // No room above, so it goes beside the one that it would cover.
      for (const o of front) {
        const apart = (l.w + o.w) / 2 + gap;
        if (Math.abs(l.x - o.x) >= apart || Math.abs(l.y - o.y) >= (l.h + o.h) / 2) continue;
        l.x = o.x - apart > l.w / 2 ? o.x - apart : o.x + apart;
      }
    }
    const fits = (x: Label) => x.x >= x.w / 2 && x.x <= w - x.w / 2 && !front.some((o) => covers(x, o));
    if (!fits(l)) Object.assign(l, nearest(l, { w, top, bottom }, fits));
  });
}

/** The closest place that is still free. */
function nearest(l: Label, { w, top, bottom }: Room, fits: (x: Label) => boolean): Label {
  let [best, far] = [l, Infinity];
  for (let y = bottom; y >= top + l.h; y -= 6) {
    for (let x = l.w / 2; x <= w - l.w / 2; x += 6) {
      const away = Math.hypot(x - l.x, y - l.y);
      const there = { ...l, x, y };
      if (away < far && fits(there)) [best, far] = [there, away];
    }
  }
  return best;
}
