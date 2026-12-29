import { useEffect, useRef, useState } from "react";

import { places, rooms } from "./plan";
import { Explorer } from "./explorer";
import { gestures } from "./gestures";
import { named, t } from "../text";

/** The city to walk through without a match. */
export function Explore({ onClose, onFail }: { onClose: () => void; onFail: () => void }) {
  const view = useRef<HTMLDivElement>(null);
  const explorer = useRef<Explorer>(undefined);
  const [place, setPlace] = useState("");
  const [inside, setInside] = useState(false);
  const [walking, setWalking] = useState(false);
  const [thing, setThing] = useState("");
  const [down, setDown] = useState<readonly string[]>([]);

  const visit = (id: string) => {
    setPlace(id);
    setInside(false);
    setWalking(false);
    setThing("");
    explorer.current?.visit(id);
  };
  const enter = () => {
    if (walking) return;
    setWalking(true);
    void explorer.current?.enter(place).then(() => {
      setWalking(false);
      setInside(true);
    });
  };
  const back = () => {
    if (inside || walking) visit(place);
    else if (place) visit("");
    else onClose();
  };
  const tap = (x: number, y: number) => {
    const hit = explorer.current?.at(x, y);
    if (hit?.kind === "place") {
      if (hit.id !== place) visit(hit.id);
    } else if (hit?.kind === "door") enter();
    else setThing(hit?.id ?? "");
  };

  // The newest answers are kept in a ref, so the 3D view is made only once.
  const now = useRef({ tap, back, onFail });
  useEffect(() => {
    now.current = { tap, back, onFail };
  });
  useEffect(() => {
    const here = view.current;
    if (!here) return;
    let city: Explorer;
    try {
      city = new Explorer(here);
    } catch {
      now.current.onFail();
      return;
    }
    explorer.current = city;
    const stop = gestures(here, {
      drag: (dx, dy) => { city.drag(dx, dy); },
      move: (dx, dy) => { city.move(dx, dy); },
      zoom: (by) => { city.zoom(by); },
      tap: (x, y) => { now.current.tap(x, y); },
      touch: () => { city.touch(); },
    });
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") now.current.back();
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      stop();
      city.close();
    };
  }, []);
  // New labels need their places.
  useEffect(() => {
    explorer.current?.touch();
  }, [place, inside, thing]);

  const name = place && named(`district.${place}`);
  const dark = down.includes(place);
  const words = thing
    ? named(`inside.${thing}.text`)
    : dark
      ? t("explore.down", { place: name })
      : inside
        ? t("explore.hint.inside")
        : place
          ? named(`about.${place}`)
          : t("explore.hint.city");
  return (
    <main className="explore">
      <div className={walking ? "world walking" : "world"} ref={view}>
        {!place && places.map(({ id }) => (
          <button key={id} className="spot" data-spot={id} onClick={() => { visit(id); }}>
            {named(`district.${id}`)}
          </button>
        ))}
        {place && !inside && !walking && (
          <button className="spot enter" data-spot="door" onClick={enter}>
            {t("explore.enter")}
          </button>
        )}
        {inside && rooms[place]?.things.map(({ id }) => (
          <button key={id} className="spot" data-spot={id} aria-pressed={id === thing} onClick={() => { setThing(id === thing ? "" : id); }}>
            {named(`inside.${id}`)}
          </button>
        ))}
        <i className="curtain" />
      </div>
      <div className="explore-top">
        <button onClick={back}>{t(inside ? "explore.outside" : place ? "explore.city" : "explore.home")}</button>
        <h1>{name || t("app.title")}</h1>
        <span className="zoom">
          <button aria-label={t("explore.further")} onClick={() => { explorer.current?.zoom(1.25); }}>−</button>
          <button aria-label={t("explore.closer")} onClick={() => { explorer.current?.zoom(0.8); }}>+</button>
        </span>
      </div>
      <div className="explore-words">
        <div role="status">
          {thing && <h2>{named(`inside.${thing}`)}</h2>}
          <p>{words}</p>
        </div>
        {place && (
          <button
            aria-pressed={dark}
            onClick={() => {
              setDown(dark ? down.filter((d) => d !== place) : [...down, place]);
              explorer.current?.fail(place, !dark);
            }}
          >
            {t(dark ? "explore.mend" : "explore.fail")}
          </button>
        )}
      </div>
    </main>
  );
}
