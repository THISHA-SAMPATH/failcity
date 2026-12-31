import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";

import type { Explorer } from "../explore/explorer";
import { gestures } from "../explore/gestures";
import type { HeardCall, View } from "../gen/failcity/v1/game_pb";
import { t } from "../text";
import { isJump, lightsOf } from "./scene";
import { attacksOf, callsOf, flightOf } from "./tell";

export interface Moment {
  subscribe: (f: () => void) => () => void;
  view: () => Pick<View, "tick" | "districts" | "attacks" | "results"> | undefined;
  calls: () => readonly HeardCall[];
  ticksPerSecond: number;
}

export interface Ground {
  /** The district under a point of the page. */
  at: (x: number, y: number) => string | undefined;
}

const buttons = 44; // pixels, the row at the bottom

interface Props {
  maker: typeof Explorer;
  source: Moment;
  /** The district whose room the player is in. */
  inside: string;
  ground: Ref<Ground>;
  children: ReactNode;
  onTap: (district: string) => void;
  onOutside: () => void;
  onFail: () => void;
  onSlow: () => void;
}

/**
 * The 3D city of a match. It is told only what this player's own view holds,
 * and never a clue or which district needs which.
 */
export function City3D({ maker, source, inside, ground, children, onTap, onOutside, onFail, onSlow }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const explorer = useRef<Explorer>(undefined);
  const [arrived, setArrived] = useState("");
  const walking = inside !== "" && arrived !== inside;
  const now = useRef({ onTap, onFail, onSlow });
  useEffect(() => {
    now.current = { onTap, onFail, onSlow };
    // The signs may have got other words.
    const facts = host.current?.parentElement?.querySelector<HTMLElement>(".facts");
    const over = facts && getComputedStyle(facts).position === "absolute" ? facts.offsetHeight : 0;
    explorer.current?.relabel(Math.max(buttons, over + 4));
  });
  const at = (x: number, y: number) => {
    if (inside) return inside; // the whole room belongs to it
    const hit = explorer.current?.at(x, y);
    return hit?.kind === "place" ? hit.id : explorer.current?.closest(x, y);
  };
  const tapped = useRef(at);
  useEffect(() => {
    tapped.current = at;
  });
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
    const said = new Map<string, string>();
    /** Tells the city only what is new. */
    const news = (what: string, value: unknown, first: unknown, tell: () => void) => {
      const now = JSON.stringify(value);
      if ((said.get(what) ?? JSON.stringify(first)) !== now) tell();
      said.set(what, now);
    };
    const paint = () => {
      const view = source.view();
      if (!view) return;
      const jump = isJump(old, view);
      for (const { id, lit } of lightsOf({ districts: view.districts })) {
        if (shown.get(id) !== lit) city.dim(id, lit, jump);
        shown.set(id, lit);
      }
      const attacks = attacksOf(view);
      for (const { id } of view.districts?.items ?? []) {
        const here = attacks.get(id) ?? [];
        news(id, here, [], () => { city.strike(id, here, false); });
      }
      const flight = flightOf(view, source.ticksPerSecond);
      const flights = flight ? [flight] : [];
      news("flights", flights, [], () => { city.keepers(flights); });
      const calls = callsOf(source.calls(), view.tick ?? 0, source.ticksPerSecond);
      news("calls", calls, [], () => { city.beams(calls); });
      old = view;
    };
    paint();
    const leave = source.subscribe(paint);
    const stop = gestures(here, {
      drag: (dx, dy) => { city.drag(dx, dy); },
      move: (dx, dy) => { city.move(dx, dy); },
      zoom: (by) => { city.zoom(by); },
      tap: (x, y) => {
        const id = tapped.current(x, y);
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
  // After the city itself was made.
  useEffect(() => {
    if (!inside) return;
    let here = true;
    const city = explorer.current;
    void city?.enter(inside).then(() => { if (here) setArrived(inside); });
    return () => {
      here = false;
      setArrived("");
      if (explorer.current === city) city?.visit("");
    };
  }, [inside]);
  return (
    <div className={walking ? "world walking" : "world"} ref={host}>
      {children}
      <i className="curtain" />
      <span className="zoom">
        <button onClick={() => { if (inside) onOutside(); else explorer.current?.visit(""); }}>{t(inside ? "explore.outside" : "explore.city")}</button>
        <button aria-label={t("explore.further")} onClick={() => { explorer.current?.zoom(1.25); }}>−</button>
        <button aria-label={t("explore.closer")} onClick={() => { explorer.current?.zoom(0.8); }}>+</button>
      </span>
    </div>
  );
}
