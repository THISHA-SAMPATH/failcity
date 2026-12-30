import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { monitors, places, rooms } from "./plan";
import { Play } from "./play";
import { read } from "./progress";
import { Attacks, RaidEnd } from "./BreakerPanel";
import { Daily } from "./DailyPanel";
import { today } from "./daily";
import { can, seconds, type Keeper } from "./breaker";
import { Raider } from "./raider";
import { End, Levels, Orders, People, Stars } from "./RescuePanel";
import { lowest, open as troubles, starsFrom, worth } from "./rescue";
import { Solo } from "../sound/solo";
import { Explorer } from "./explorer";
import { gestures } from "./gestures";
import { named, t } from "../text";

export type Way = "look" | "daily" | "rescue" | "breaker";

/** The city to walk through without a match, and the games for one player in it. */
export function Explore({ way, onClose, onFail }: { way: Way; onClose: () => void; onFail: () => void }) {
  const view = useRef<HTMLDivElement>(null);
  const explorer = useRef<Explorer>(undefined);
  const [place, setPlace] = useState("");
  const [inside, setInside] = useState(false);
  const [walking, setWalking] = useState(false);
  const [thing, setThing] = useState("");
  const [down, setDown] = useState<readonly string[]>([]);
  const [choosing, setChoosing] = useState<Way>(way);
  const [sound] = useState(() => new Solo(localStorage));
  const [muted, setMuted] = useState(sound.muted);
  const [play] = useState(() => new Play(sound, localStorage));
  const game = useSyncExternalStore(play.subscribe, play.get);
  const [raider] = useState(() => new Raider(sound, localStorage));
  const raid = useSyncExternalStore(raider.subscribe, raider.get);
  const [picked, setPicked] = useState("");
  const [denied, setDenied] = useState(false);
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
  const start = (level = 1) => {
    down.forEach((d) => explorer.current?.fail(d, false));
    setDown([]);
    setPicked("");
    setDenied(false);
    visit("");
    const seed = Math.floor(Math.random() * 1e6);
    if (choosing === "daily") play.startDay(today(new Date()));
    else if (choosing === "breaker") raider.start(level, seed);
    else play.start(level, seed);
  };
  // A game ends here, and its levels are shown again.
  const quit = () => {
    play.stop();
    raider.stop();
    visit("");
  };
  const strike = (id: string, attack: string) => {
    setDenied(!raider.strike(id, attack));
    setPicked("");
  };
  /** A building was chosen: to hit it, or to go there. */
  const choose = (id: string) => {
    if (raid && picked) strike(id, picked);
    else visit(id);
  };
  const back = () => {
    if (inside || walking) visit(place);
    else if (place) visit("");
    else if (game ?? raid) quit();
    else if (choosing !== "look" && way === "look") setChoosing("look");
    else onClose();
  };
  const tap = (x: number, y: number) => {
    const hit = explorer.current?.at(x, y);
    if (hit?.kind === "place") {
      if (hit.id !== place) choose(hit.id);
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
    const joined = {
      fail: (id: string, broken: boolean) => { city.fail(id, broken); },
      strike: (id: string, attacks: readonly string[]) => { city.strike(id, attacks); },
      keepers: (all: readonly Keeper[]) => { city.keepers(all); },
      play: (on: boolean) => { city.play(on); },
      lost: () => { now.current.visit(""); },
    };
    play.join(joined);
    raider.join(joined);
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
      raider.stop();
      raider.join(undefined);
      sound.close();
      city.close();
    };
  }, [play, raider, sound]);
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
  const playing = (game && !game.end) ?? (raid && !raid.end);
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
        {!place && (choosing === "look" || playing) && places.map(({ id }) => (
          <button key={id} className={(game && troubles(game).some((x) => x.place === id)) ?? raid?.faults.some((f) => f.place === id) ? "spot alarm" : raid && picked && can(raid, id, picked) ? "spot clue" : "spot"} data-spot={id} onClick={() => { choose(id); }}>
            {named(`district.${id}`)}
          </button>
        ))}
        {place && !inside && !walking && (choosing === "look" || playing) && (
          <button className="spot enter" data-spot="door" onClick={enter}>
            {t("explore.enter")}
          </button>
        )}
        {inside && !tool && !raid && rooms[place]?.things.map(({ id }) => (
          <button key={id} className={trouble && (id === "servers" || id === monitors[place]) ? "spot clue" : "spot"} data-spot={id} aria-pressed={id === thing} onClick={() => { setThing(id === thing ? "" : id); }}>
            {named(`inside.${id}`)}
          </button>
        ))}
        <i className="curtain" />
      </div>
      <div className="explore-top">
        <button onClick={back}>{t(inside ? "explore.outside" : place ? "explore.city" : (game ?? raid) ? "rescue.stop" : "explore.home")}</button>
        <h1>{name || t("app.title")}</h1>
        <span className="zoom">
          <button aria-label={t("explore.further")} onClick={() => { explorer.current?.zoom(1.25); }}>−</button>
          <button aria-label={t("explore.closer")} onClick={() => { explorer.current?.zoom(0.8); }}>+</button>
        </span>
      </div>
      {playing && (
        <div className="rescue-bar">
          {game ? (
            <People count={game.people} marks={starsFrom}><Stars count={worth(game.people)} /></People>
          ) : (
            <People count={raid?.people ?? 0} marks={[lowest]}><span className="left">{t("breaker.left", { s: Math.ceil(seconds - (raid?.time ?? 0)) })}</span></People>
          )}
          <button onClick={() => { sound.mute(!muted); setMuted(!muted); }}>{t(muted ? "sound.off" : "sound.on")}</button>
        </div>
      )}
      <div className="explore-words">
        {choosing === "daily" && (!game || game.end) ? (
          <Daily game={game} practice={play.practice} onPlay={() => { start(); }} onClose={() => { quit(); setChoosing("look"); }} />
        ) : game?.end ? (
          <End game={game} onPlay={start} onClose={quit} />
        ) : raid?.end ? (
          <RaidEnd raid={raid} onPlay={start} onClose={quit} />
        ) : raid ? (
          <Attacks
            raid={raid}
            place={place}
            picked={picked}
            denied={denied}
            onPick={(id) => {
              setDenied(false);
              if (place) strike(place, id);
              else setPicked(id === picked ? "" : id);
            }}
          />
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
        ) : choosing === "rescue" || choosing === "breaker" ? (
          <Levels game={choosing} won={read(localStorage, choosing === "breaker" ? raider.key : play.key)} onPlay={start} onClose={() => { setChoosing("look"); }} />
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
            {!place && (
              <div className="alarms">
                <button onClick={() => { setChoosing("daily"); }}>{t("daily.title")}</button>
                <button onClick={() => { setChoosing("rescue"); }}>{t("rescue.title")}</button>
                <button onClick={() => { setChoosing("breaker"); }}>{t("breaker.title")}</button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
