import { useEffect, useImperativeHandle, useRef, type ReactNode, type Ref } from "react";

import type { Explorer } from "../explore/explorer";
import { gestures } from "../explore/gestures";
import type { View } from "../gen/failcity/v1/game_pb";
import { t } from "../text";
import type { Source } from "./CityArt";
import { isJump, lightsOf } from "./scene";

export interface Ground {
  /** The district under a point of the page. */
  at: (x: number, y: number) => string | undefined;
}

const buttons = 44; // pixels, the row at the bottom

interface Props {
  maker: typeof Explorer;
  source: Source;
  ground: Ref<Ground>;
  children: ReactNode;
  onTap: (district: string) => void;
  onFail: () => void;
  onSlow: () => void;
}

/**
 * The 3D city of a match. It is told the state of each district and nothing
 * else, so it cannot show what this player may not know.
 */
export function City3D({ maker, source, ground, children, onTap, onFail, onSlow }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const explorer = useRef<Explorer>(undefined);
  const now = useRef({ onTap, onFail, onSlow });
  useEffect(() => {
    now.current = { onTap, onFail, onSlow };
    // The signs may have got other words.
    const facts = host.current?.parentElement?.querySelector<HTMLElement>(".facts");
    const over = facts && getComputedStyle(facts).position === "absolute" ? facts.offsetHeight : 0;
    explorer.current?.relabel(Math.max(buttons, over + 4));
  });
  const at = (x: number, y: number) => {
    const hit = explorer.current?.at(x, y);
    return hit?.kind === "place" ? hit.id : explorer.current?.closest(x, y);
  };
  useImperativeHandle(ground, () => ({ at }));
  useEffect(() => {
    const here = host.current;
    if (!here) return;
    let city: Explorer;
    try {
      city = new maker(here, () => { now.current.onSlow(); });
    } catch {
      now.current.onFail();
      return;
    }
    explorer.current = city;
    city.keep();
    city.relabel(buttons);
    let old: Pick<View, "tick"> | undefined;
    const shown = new Map<string, number>();
    const paint = () => {
      const view = source.view();
      if (!view) return;
      const jump = isJump(old, view);
      for (const { id, lit } of lightsOf({ districts: view.districts })) {
        if (shown.get(id) !== lit) city.dim(id, lit, jump);
        shown.set(id, lit);
      }
      old = view;
    };
    paint();
    const leave = source.subscribe(paint);
    const stop = gestures(here, {
      drag: (dx, dy) => { city.drag(dx, dy); },
      move: (dx, dy) => { city.move(dx, dy); },
      zoom: (by) => { city.zoom(by); },
      tap: (x, y) => {
        const id = at(x, y);
        if (id) now.current.onTap(id);
      },
      touch: () => { city.touch(); },
    }, false);
    return () => {
      leave();
      stop();
      explorer.current = undefined;
      city.close();
    };
  }, [maker, source]);
  return (
    <div className="world" ref={host}>
      {children}
      <span className="zoom">
        <button onClick={() => { explorer.current?.visit(""); }}>{t("explore.city")}</button>
        <button aria-label={t("explore.further")} onClick={() => { explorer.current?.zoom(1.25); }}>−</button>
        <button aria-label={t("explore.closer")} onClick={() => { explorer.current?.zoom(0.8); }}>+</button>
      </span>
    </div>
  );
}
