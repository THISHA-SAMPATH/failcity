import type { ReactNode } from "react";

import { cards } from "../cards";
import { named, t } from "../text";
import { monitors } from "./plan";
import { open, stars, type Rescue, type Trouble } from "./rescue";
import { repairs } from "./repair";

export function Stars({ count }: { count: number }) {
  return (
    <span className="stars" role="img" aria-label={t("rescue.stars", { n: count })}>
      {"★".repeat(count)}
      <i>{"★".repeat(3 - count)}</i>
    </span>
  );
}

/** The levels that can be played: those that were won, and the next one. */
export function Levels({ game, won, onPlay, onClose }: { game: "rescue" | "breaker"; won: readonly number[]; onPlay: (level: number) => void; onClose: () => void }) {
  return (
    <>
      <h2>{t(`${game}.title`)}</h2>
      <p>{t(`${game}.how`)}</p>
      <ul className="levels">
        {[...won, 0].map((n, i) => (
          <li key={i}>
            <button className={n === 0 ? "next" : ""} onClick={() => { onPlay(i + 1); }}>
              {t("rescue.level", { n: i + 1 })} <Stars count={n} />
            </button>
          </li>
        ))}
      </ul>
      <button onClick={onClose}>{t("rescue.look")}</button>
    </>
  );
}

/** How many people are still here, with marks where something is won. */
export function People({ count, marks, children }: { count: number; marks: readonly number[]; children: ReactNode }) {
  const share = (n: number) => `${String((n / cards.start) * 100)}%`;
  const people = Math.round(count);
  return (
    <div className="saved">
      <b>{t("rescue.people", { n: people.toLocaleString("en") })} {children}</b>
      <div role="meter" aria-label={t("rescue.meter")} aria-valuemin={0} aria-valuemax={cards.start} aria-valuenow={people}>
        <i style={{ width: share(count) }} />
        {marks.map((n) => <u key={n} style={{ left: share(n) }} />)}
      </div>
    </div>
  );
}

interface Hands {
  onGo: (place: string) => void;
  onTool: (tool: string) => void;
  onHelp: () => void;
}

/** What to do now, while the clock runs. */
export function Orders({ game, place, inside, thing, onGo, onTool, onHelp }: { game: Rescue; place: string; inside: boolean; thing: string } & Hands) {
  const here = open(game).find((x) => x.place === place);
  const others = open(game).filter((x) => x.place !== place);
  const known = place ? named(`district.${place}`) : "";
  const mended = game.troubles.find((x) => x.place === place && x.mended);
  return (
    <>
      <div role="status">
        {here ? <Trouble x={here} name={known} inside={inside} thing={thing} locked={game.time < game.lockedUntil} /> : mended ? <Mended x={mended} name={known} /> : <p>{others.length > 0 ? t("rescue.alarm") : t("rescue.calm")}</p>}
      </div>
      {here && inside && !here.tool && (
        <div className="tools-here">
          {here.choices.map((id) => (
            <button key={id} disabled={game.time < game.lockedUntil} onClick={() => { onTool(id); }}>
              <b>{named(`tool.${id}.name`)}</b>
              <small>{named(`tool.${id}.effect`)}</small>
            </button>
          ))}
        </div>
      )}
      {here?.tool && inside && <button onClick={onHelp}>{named(`rescue.${repairs[here.tool] ?? "pull"}.button`)}</button>}
      {others.length > 0 && (
        <div className="alarms">
          {others.map((x) => (
            <button key={x.place} className="alarm" onClick={() => { onGo(x.place); }}>
              {t("rescue.fly", { place: named(`district.${x.place}`) })}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function Trouble({ x, name, inside, thing, locked }: { x: Trouble; name: string; inside: boolean; thing: string; locked: boolean }) {
  if (!inside) return <><h2>{t("rescue.broken", { place: name })}</h2><p>{named(`symptom.${x.case.symptom}`)} {t("rescue.enter")}</p></>;
  if (x.tool) return <><h2>{named(`tool.${x.tool}.name`)}</h2><p>{named(`rescue.${repairs[x.tool] ?? "pull"}.how`)}</p></>;
  if (locked) return <p>{t("rescue.wrong")}</p>;
  const clues = thing === "servers" ? x.case.logs.map((l) => `log.${l}`) : thing === monitors[x.place] ? x.case.readings.map((r) => `reading.${r}`) : [];
  if (clues.length === 0) return <p>{t(thing ? "rescue.noclue" : "rescue.search")}</p>;
  return <><h2>{named(`inside.${thing}`)}</h2><ul className="clues">{clues.map((c) => <li key={c}>{named(c)}</li>)}</ul></>;
}

function Mended({ x, name }: { x: Trouble; name: string }) {
  return <><h2>{t("rescue.mended", { place: name })}</h2><p><Cause x={x} /></p></>;
}

function Cause({ x }: { x: Trouble }) {
  return t("rescue.cause", { attack: named(`attack.${x.case.attack}.name`), real: named(`attack.${x.case.attack}.real_name`) });
}

/** What was broken, and what helps. */
export function Causes({ game }: { game: Rescue }) {
  return game.troubles.filter((x) => x.at <= game.time).map((x) => (
    <li key={x.place}><b>{named(`district.${x.place}`)}:</b> <Cause x={x} /> {t("rescue.helps", { tool: named(`tool.${x.case.tools[0] ?? ""}.name`) })}</li>
  ));
}

export function End({ game, onPlay, onClose }: { game: Rescue; onPlay: (level: number) => void; onClose: () => void }) {
  const won = game.end === "won";
  return (
    <>
      <div role="status">
        <h2>{t(won ? "rescue.won" : "rescue.lost")} {won && <Stars count={stars(game)} />}</h2>
        <p>{won ? t("rescue.saved", { n: Math.round(game.people).toLocaleString("en"), s: Math.round(game.time) }) : t("rescue.left")}</p>
        <ul className="clues"><Causes game={game} /></ul>
      </div>
      <div className="alarms">
        {won && <button className="next" onClick={() => { onPlay(game.level + 1); }}>{t("rescue.next")}</button>}
        <button className={won ? "" : "next"} onClick={() => { onPlay(game.level); }}>{t("rescue.again")}</button>
        <button onClick={onClose}>{t("rescue.close")}</button>
      </div>
    </>
  );
}
