interface Hands {
  /** The place is where the finger was, on the page. */
  drag: (dx: number, dy: number, x: number, y: number) => void;
  move: (dx: number, dy: number) => void;
  zoom: (by: number) => void;
  tap: (x: number, y: number) => void;
  touch: () => void;
}

const dragFrom = 6; // pixels; less than this is a shaky tap

/**
 * Turns fingers, mouse and keys into moves. It listens on the whole view, so a
 * drag may also begin on a label. In a match the keys have other work. Returns
 * what stops it.
 */
export function gestures(view: HTMLElement, hands: Hands, keys = true): () => void {
  const down = new Map<number, { x: number; y: number }>();
  let start = { x: 0, y: 0 };
  let dragged = false;
  let slides = false;
  const stop = new AbortController();
  const { signal } = stop;
  const pair = () => {
    const [a, b] = [...down.values()];
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, wide: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) } : undefined;
  };

  view.addEventListener("pointerdown", (e) => {
    hands.touch();
    if (down.size === 0) {
      start = { x: e.clientX, y: e.clientY };
      dragged = false;
      slides = e.button === 2 || e.shiftKey;
    } else {
      dragged = true;
    }
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }, { signal });
  window.addEventListener("pointermove", (e) => {
    const old = down.get(e.pointerId);
    if (!old) return;
    if (!dragged && Math.hypot(e.clientX - start.x, e.clientY - start.y) < dragFrom) return;
    dragged = true;
    const before = pair();
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = pair();
    if (before && after) {
      hands.zoom(before.wide / after.wide);
      hands.move(after.x - before.x, after.y - before.y);
    } else {
      (slides ? hands.move : hands.drag)(e.clientX - old.x, e.clientY - old.y, old.x, old.y);
    }
  }, { signal });
  for (const end of ["pointerup", "pointercancel"] as const) {
    window.addEventListener(end, (e) => { down.delete(e.pointerId); }, { signal });
  }
  // A drag that ends on a label is not a tap on it.
  view.addEventListener("click", (e) => {
    if (dragged) {
      e.stopPropagation();
      e.preventDefault();
    } else if (!(e.target as Element).closest("button")) hands.tap(e.clientX, e.clientY);
    dragged = false;
  }, { signal, capture: true });
  view.addEventListener("wheel", (e) => {
    e.preventDefault();
    hands.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode === 1 ? 20 : 1))) * 0.003));
  }, { signal, passive: false });
  view.addEventListener("contextmenu", (e) => { e.preventDefault(); }, { signal });
  if (keys) window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const act = {
      ArrowLeft: () => { hands.drag(40, 0, 0, 0); },
      ArrowRight: () => { hands.drag(-40, 0, 0, 0); },
      ArrowUp: () => { hands.drag(0, 30, 0, 0); },
      ArrowDown: () => { hands.drag(0, -30, 0, 0); },
      "+": () => { hands.zoom(0.85); },
      "=": () => { hands.zoom(0.85); },
      "-": () => { hands.zoom(1.18); },
    }[e.key];
    if (!act) return;
    act();
    e.preventDefault();
  }, { signal });
  return () => { stop.abort(); };
}
