import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { monitors, places, rooms } from "./plan";
import { Play } from "./play";
import { read } from "./progress";
import { End, Levels, Orders, People } from "./RescuePanel";
import { open as troubles } from "./rescue";
import { Solo } from "../sound/solo";
import { Explorer } from "./explorer";
import { gestures } from "./gestures";
import { named, t } from "../text";

/** The city to walk through without a match, and City Rescue, which is played in it. */
export function Explore({ rescue, onClose, onFail }: { rescue: boolean; onClose: () => void; onFail: () => void }) {
  const view = useRef<HTMLDivElement>(null);
  const explorer = useRef<Explorer>(undefined);
  const [place, setPlace] = useState("");
  const [inside, setInside] = useState(false);
  const [walking, setWalking] = useState(false);
  const [thing, setThing] = useState("");
  const [down, setDown] = useState<readonly string[]>([]);
  const [choosing, setChoosing] = useState(rescue);
  const [sound] = useState(() => new Solo(localStorage));
  const [muted, setMuted] = useState(sound.muted);
  const [play] = useState(() => new Play(sound, localStorage));
  const game = useSyncExternalStore(play.subscribe, play.get);
  const trouble = game && !game.end ? troubles(game).find((x) => x.place === place) : undefined;
  const tool = inside ? trouble?.tool : undefined;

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
  const start = (level: number) => {
    down.forEach((d) => explorer.current?.fail(d, false));
    setDown([]);
    setChoosing(false);
    visit("");
    play.start(level, Math.floor(Math.random() * 1e6));
  };
  const choose = (on: boolean) => {
    play.stop();
    setChoosing(on);
    visit("");
  };
  const back = () => {
    if (inside || walking) visit(place);
    else if (place) visit("");
    else if (game) choose(true);
    else if (choosing && !rescue) setChoosing(false);
    else onClose();
  };
  const tap = (x: number, y: number) => {
    const hit = explorer.current?.at(x, y);
    if (hit?.kind === "place") {
      if (hit.id !== place) visit(hit.id);
    } else if (hit?.kind === "door") enter();
    else if (!tool) setThing(hit?.id ?? "");
  };

  // The newest answers are kept in a ref, so the 3D view is made only once.
  const now = useRef({ tap, back, visit, onFail });
  useEffect(() => {
    now.current = { tap, back, visit, onFail };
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
    play.join({
      fail: (id, broken) => { city.fail(id, broken); },
      play: (on) => { city.play(on); },
      lost: () => { now.current.visit(""); },
    });
    const stop = gestures(here, {
      drag: (dx, dy, x, y) => { city.drag(dx, dy, x, y); },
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
      play.stop();
      play.join(undefined);
      sound.close();
      city.close();
    };
  }, [play, sound]);
  // Once the tool is found, the hands have work to do.
  const mended = () => {
    play.mend(place);
    visit(place);
  };
  const finish = useRef(mended);
  useEffect(() => {
    finish.current = mended;
  });
  useEffect(() => {
    if (tool) explorer.current?.work(tool, () => { finish.current(); });
  }, [tool]);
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
          <button key={id} className={game && troubles(game).some((x) => x.place === id) ? "spot alarm" : "spot"} data-spot={id} onClick={() => { visit(id); }}>
            {named(`district.${id}`)}
          </button>
        ))}
        {place && !inside && !walking && (
          <button className="spot enter" data-spot="door" onClick={enter}>
            {t("explore.enter")}
          </button>
        )}
        {inside && !tool && rooms[place]?.things.map(({ id }) => (
          <button key={id} className={trouble && (id === "servers" || id === monitors[place]) ? "spot clue" : "spot"} data-spot={id} aria-pressed={id === thing} onClick={() => { setThing(id === thing ? "" : id); }}>
            {named(`inside.${id}`)}
          </button>
        ))}
        <i className="curtain" />
      </div>
      <div className="explore-top">
        <button onClick={back}>{t(inside ? "explore.outside" : place ? "explore.city" : game ? "rescue.stop" : "explore.home")}</button>
        <h1>{name || t("app.title")}</h1>
        <span className="zoom">
          <button aria-label={t("explore.further")} onClick={() => { explorer.current?.zoom(1.25); }}>−</button>
          <button aria-label={t("explore.closer")} onClick={() => { explorer.current?.zoom(0.8); }}>+</button>
        </span>
      </div>
      {game && !game.end && (
        <div className="rescue-bar">
          <People game={game} />
          <button onClick={() => { sound.mute(!muted); setMuted(!muted); }}>{t(muted ? "sound.off" : "sound.on")}</button>
        </div>
      )}
      <div className="explore-words">
        {choosing ? (
          <Levels won={read(localStorage)} onPlay={start} onClose={() => { setChoosing(false); }} />
        ) : game?.end ? (
          <End game={game} onPlay={start} onClose={() => { choose(true); }} />
        ) : game ? (
          <Orders
            game={game}
            place={place}
            inside={inside}
            thing={thing}
            onGo={visit}
            onTool={(id) => { setThing(""); play.use(place, id); }}
            onHelp={() => { explorer.current?.help(); }}
          />
        ) : (
          <>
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
            {!place && <button onClick={() => { setChoosing(true); }}>{t("rescue.title")}</button>}
          </>
        )}
      </div>
    </main>
  );
}
