import { memo, useEffect, useMemo, useRef, useState } from "react";

import { CityArt } from "../city/CityArt";
import type { Game } from "../game/game";
import { callIds, isBreaker, roleId, states } from "../game/roles";
import {
  ActKind,
  CallKind,
  CityMode,
  Role,
  type HeardCall,
  type Room,
  type Rulebook,
  type RulebookTool,
  type View,
} from "../gen/failcity/v1/game_pb";
import type { Soundscape } from "../sound/soundscape";
import { named, t } from "../text";
import { Help } from "./Guide";
import { PickButton } from "./PickButton";
import { Sky } from "./Sky";
import { Caption, SoundButton } from "./Sounds";

interface Props {
  game: Game;
  sound: Soundscape;
  role: Role;
  room: Room;
  view: View;
  rulebook: Rulebook;
  calls: HeardCall[];
}

/** What the player has in hand before they point at a district. */
type Pick =
  | { do: "act"; kind: ActKind; item: string; onLink: boolean }
  | { do: "say"; kind: CallKind; tool: string };

const samePick = (a: Pick | undefined, b: Pick) => JSON.stringify(a) === JSON.stringify(b);
const place = (id: string) => named(`district.${id}`);
const toolName = (id: string) => named(`tool.${id}.name`);
const goal = 5000;
const fullEnergy = 10;

function pickName(p: Pick): string {
  if (p.do === "act") {
    if (p.kind === ActKind.FAKE_SYMPTOM) return t("match.fake");
    return p.kind === ActKind.USE_TOOL ? toolName(p.item) : named(`attack.${p.item}.name`);
  }
  switch (p.kind) {
    case CallKind.LOOK_AT:
      return t("pick.look-at");
    case CallKind.FALSE_ALARM:
      return t("pick.false-alarm");
    case CallKind.STRIKE:
      return t("pick.strike");
    case CallKind.DIDNT_HELP:
      return t("pick.didnt-help", { tool: toolName(p.tool) });
    default:
      return toolName(p.tool);
  }
}

export function Match(props: Props) {
  return (
    <main className={`match ${isBreaker(props.role) ? "breakers" : "keepers"}`}>
      <Top {...props} />
      <Board {...props} />
    </main>
  );
}

const secondsLeft = (until: number, view: View, rulebook: Rulebook) =>
  Math.max(0, Math.ceil((until - (view.tick ?? 0)) / rulebook.ticksPerSecond));

function Top({ view, rulebook, room, role, sound }: Props) {
  const left = secondsLeft(view.endTick ?? 0, view, rulebook);
  const people = view.people ?? 0;
  return (
    <header>
      <Sky passed={(view.tick ?? 0) / Math.max(1, view.endTick ?? 1)} lit={people / (2 * goal)} />
      <p className="clock">{t("match.time", { time: `${String(Math.floor(left / 60))}:${String(left % 60).padStart(2, "0")}` })}</p>
      <p className="people">{t("match.people", { people: people.toLocaleString("en") })}</p>
      <p className="goal">{t(isBreaker(role) ? "goal.breakers" : "goal.keepers", { people: goal.toLocaleString("en") })}</p>
      <p className="mode">{t(room.cityMode === CityMode.LIVE ? "mode.live" : "mode.simulated")}</p>
      <Help role={role} />
      <SoundButton sound={sound} />
      <Caption sound={sound} />
    </header>
  );
}

function Energy({ energy }: { energy: number }) {
  return (
    <span className="pips" aria-hidden="true">
      {Array.from({ length: fullEnergy }, (_, i) => (
        <i key={i} className={i < energy ? "full" : ""} />
      ))}
    </span>
  );
}

function Cost({ cost }: { cost: number }) {
  return (
    <span className="cost">
      <span className="unseen">{t("match.cost", { cost })}</span>
      <span aria-hidden="true">{cost}</span>
    </span>
  );
}

/** Every countdown on the board, as the seconds that it shows. */
function countdowns({ view, rulebook }: Props): string {
  const until = [
    ...(view.tools?.items.map((x) => x.lockedUntil) ?? []),
    ...(view.logs?.items.map((x) => x.openUntil) ?? []),
    ...(view.hand?.nextCardTicks ?? []),
  ];
  return until.map((u) => secondsLeft(u, view, rulebook)).join();
}

// The tick and the people change ten times a second and only show at the top.
// Drawing the whole board as often makes taps feel late on a slow phone.
function sameBoard(a: Props, b: Props): boolean {
  const { view: oldView, ...old } = a;
  const { view, ...now } = b;
  const often = ["tick", "people", "endTick"];
  const same = <T extends object>(x: T, y: T) =>
    [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => often.includes(k) || Object.is(x[k as keyof T], y[k as keyof T]));
  return same(old, now) && same(oldView, view) && countdowns(a) === countdowns(b);
}

const Board = memo(function Board({ game, role, view, rulebook, calls }: Props) {
  const [pick, setPick] = useState<Pick>();
  const [link, setLink] = useState<{ pick: Pick; district: string; needs: string[] }>();
  const [faking, setFaking] = useState(false);
  const [say, setSay] = useState(`${named(`job.${roleId(role)}`)} ${t("match.hint")}`);
  const at = useRef(0);
  const city = useRef<HTMLUListElement>(null);

  const tick = view.tick ?? 0;
  const energy = view.energy ?? 0;
  const seconds = (until: number) => secondsLeft(until, view, rulebook);
  const breaker = isBreaker(role);

  const send = async (p: Pick, district: string, need = "") => {
    setPick(undefined);
    setLink(undefined);
    setFaking(false);
    const name = need
      ? t("match.on_link", { name: pickName(p), place: place(district), need: place(need) })
      : t("match.on", { name: pickName(p), place: place(district) });
    setSay(t("match.sending", { name }));
    const reason = await game.ask(
      p.do === "act"
        ? { case: "act", value: { kind: p.kind, item: p.item, district, need } }
        : { case: "say", value: { kind: p.kind, district, tool: p.tool } },
    );
    setSay(reason ? `${name}: ${named(`refused.${reason}`)}` : t("match.sent", { name }));
  };

  const play = (p: Pick | undefined, district: string) => {
    if (!p) {
      setSay(t("match.pick_first"));
      return;
    }
    if (p.do === "act" && p.onLink) {
      const needs = view.links?.items.filter((l) => l.district === district).map((l) => l.need) ?? [];
      if (needs.length === 0) {
        setSay(`${pickName(p)}: ${t("refused.unknown-target")}`);
        return;
      }
      if (needs.length > 1) {
        setLink({ pick: p, district, needs });
        return;
      }
      void send(p, district, needs[0]);
      return;
    }
    void send(p, district);
  };

  const choose = (p: Pick) => {
    setLink(undefined);
    if (samePick(pick, p)) {
      setPick(undefined);
      setSay(t("match.hint"));
      return;
    }
    setPick(p);
    const effect = p.do === "act" && p.kind === ActKind.PLAY_CARD ? "attack" : "tool";
    const id = p.do === "act" ? p.item : p.kind === CallKind.USE_TOOL ? p.tool : "";
    const what = id && !(p.do === "act" && p.kind === ActKind.FAKE_SYMPTOM) ? `${named(`${effect}.${id}.effect`)} ` : "";
    setSay(what + t("match.pick_place", { name: pickName(p) }));
  };

  const card = (id: string): Pick => ({
    do: "act",
    kind: ActKind.PLAY_CARD,
    item: id,
    onLink: rulebook.attacks.find((a) => a.id === id)?.onLink ?? false,
  });
  // Only the Fixer uses tools. The other Keepers suggest one with the same tap.
  const tool = (id: string): Pick =>
    role === Role.FIXER
      ? { do: "act", kind: ActKind.USE_TOOL, item: id, onLink: false }
      : { do: "say", kind: CallKind.USE_TOOL, tool: id };
  const hand = view.hand?.items ?? [];
  const numbered = breaker ? hand.map((c) => card(c.id)) : rulebook.tools.map((x) => tool(x.id));

  const focus = (i: number) => {
    const n = rulebook.districts.length;
    at.current = (i + n) % n;
    city.current?.querySelectorAll<HTMLElement>("button[data-district]")[at.current]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    // An open window has its own use for the arrows and Escape.
    if (document.querySelector("dialog[open]")) return;
    const p = numbered[Number(e.key) - 1];
    if (p) {
      choose(p);
      if (!samePick(pick, p)) focus(at.current);
    } else if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      focus(city.current?.contains(document.activeElement) ? at.current + 1 : at.current);
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      focus(city.current?.contains(document.activeElement) ? at.current - 1 : at.current);
    } else if (e.key === "Escape") {
      setPick(undefined);
      setLink(undefined);
      setFaking(false);
      setSay(t("match.hint"));
    } else {
      return;
    }
    e.preventDefault();
  };
  // The newest handler is kept in a ref, so ten views a second do not add and
  // remove listeners all the time.
  const keys = useRef(onKey);
  useEffect(() => {
    keys.current = onKey;
  });
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      keys.current(e);
    };
    window.addEventListener("keydown", f);
    return () => {
      window.removeEventListener("keydown", f);
    };
  }, []);

  const source = useMemo(() => ({ subscribe: game.subscribe, view: () => game.get().view }), [game]);

  const button = (p: Pick, inside: React.ReactNode, hotkey?: number, faint = false) => (
    <PickButton
      key={JSON.stringify(p)}
      hotkey={hotkey}
      picked={samePick(pick, p)}
      faint={faint}
      onPick={() => { choose(p); }}
      onDrop={(d) => { play(p, d); }}
    >
      {inside}
    </PickButton>
  );
  const toolInside = (x: RulebookTool) => {
    const until = view.tools?.items.find((i) => i.id === x.id)?.lockedUntil ?? 0;
    return (
      <>
        <b>{toolName(x.id)}</b> <Cost cost={x.cost} />
        <small className={until > tick ? "" : "effect"}>
          {until > tick ? t("match.locked", { seconds: seconds(until) }) : named(`tool.${x.id}.effect`)}
        </small>
      </>
    );
  };
  const wrong = view.results?.items.findLast((r) => r.result === "wrong-tool");
  const extraCalls: Pick[] = breaker
    ? [{ do: "say", kind: CallKind.STRIKE, tool: "" }]
    : [
        { do: "say", kind: CallKind.LOOK_AT, tool: "" },
        { do: "say", kind: CallKind.FALSE_ALARM, tool: "" },
      ];

  const feed = [
    ...calls.map((c) => ({
      tick: c.tick,
      who: named(`role.${roleId(c.from)}`),
      text: named(`call.${callIds[c.kind]}`).replace("{tool}", toolName(c.tool)).replace("{place}", place(c.district)),
    })),
    ...(view.results?.items ?? []).map((r) => ({
      tick: r.tick,
      who: t("room.you"),
      text: `${t("match.on", { name: toolName(r.tool), place: place(r.district) })} ${named(`result.${r.result}`)}`,
    })),
  ]
    .sort((a, b) => b.tick - a.tick)
    .slice(0, 6);

  return (
    <>
      <div className="stage">
        <div className="scene">
          <ul className={pick ? "city aiming" : "city"} ref={city}>
            {view.districts?.items.map((d, i) => (
              <li key={d.id}>
                <button
                  className={`district ${states[d.state].id}`}
                  data-district={d.id}
                  onFocus={() => { at.current = i; }}
                  onClick={() => { play(pick, d.id); }}
                >
                  <span className="art" data-art={d.id} />
                  <span className="name">
                    <b>{place(d.id)}</b> <Needs id={d.id} view={view} />
                  </span>
                  <span className="state">
                    <i aria-hidden="true">{states[d.state].shape}</i> {named(`state.${states[d.state].id}`)}
                  </span>
                  <DistrictFacts id={d.id} view={view} seconds={seconds} />
                </button>
              </li>
            ))}
          </ul>
          <CityArt source={source} />
        </div>
      </div>

      <ul className="feed" aria-label={t("match.heard")}>
        {feed.length === 0 && <li>{t("match.quiet")}</li>}
        {feed.map((f, i) => (
          <li key={`${String(f.tick)}-${String(i)}`}>
            <b>{f.who}:</b> {f.text}
          </li>
        ))}
      </ul>

      <p className="say" role="status">
        {say}
      </p>

      {link && (
        <div className="choose">
          <p>{t("match.link", { name: place(link.district) })}</p>
          {link.needs.map((n, i) => (
            // The keyboard goes straight to the first answer.
            <button key={n} autoFocus={i === 0} onClick={() => void send(link.pick, link.district, n)}>
              {place(n)}
            </button>
          ))}
          <button onClick={() => { setLink(undefined); }}>{t("match.cancel")}</button>
        </div>
      )}
      {faking && (
        <div className="choose">
          <p>{t("match.fake_pick")}</p>
          {rulebook.attacks.map((a) => (
            <button
              key={a.id}
              onClick={() => {
                setFaking(false);
                choose({ do: "act", kind: ActKind.FAKE_SYMPTOM, item: a.id, onLink: false });
              }}
            >
              {named(`symptom.${a.symptom}`)}
            </button>
          ))}
          <button onClick={() => { setFaking(false); }}>{t("match.cancel")}</button>
        </div>
      )}

      <section className="hand">
        <div className="energy">
          <h1>{named(`role.${roleId(role)}`)}</h1>
          <p>
            {t("match.energy", { energy })} <Energy energy={energy} />
          </p>
          {view.keeperEnergy !== undefined && <p className="theirs">{t("match.keeper_energy", { energy: view.keeperEnergy })}</p>}
        </div>
        <h2>{t(breaker ? "match.hand" : role === Role.FIXER ? "match.tools" : "match.suggest")}</h2>
        <div className="picks">
          {breaker
            ? hand.map((c, i) =>
                button(
                  card(c.id),
                  <>
                    <b>{named(`attack.${c.id}.name`)}</b> <Cost cost={c.cost} />
                    <small className="card-effect">{named(`attack.${c.id}.effect`)}</small>
                  </>,
                  i + 1,
                  c.cost > energy,
                ),
              )
            : rulebook.tools.map((x, i) => {
                const locked = (view.tools?.items.find((y) => y.id === x.id)?.lockedUntil ?? 0) > tick;
                return button(tool(x.id), toolInside(x), i + 1, role === Role.FIXER && (locked || x.cost > energy));
              })}
          {view.hand?.nextCardTicks.map((n, i) => (
            <p key={i} className="pick waiting">
              {t("match.next_card", { seconds: seconds(n) })}
            </p>
          ))}
          {view.fakesLeft !== undefined && (
            <button className="pick" disabled={view.fakesLeft === 0} onClick={() => { setFaking(!faking); }}>
              <b>{t(view.fakesLeft > 0 ? "match.fake" : "match.fake_done")}</b>
            </button>
          )}
        </div>
        <small className="keys">{t("match.keys", { last: breaker ? 4 : 8 })}</small>
      </section>

      <section className="talk">
        <h2>{t("match.calls")}</h2>
        <div className="picks calls">
          {extraCalls.map((p) => button(p, pickName(p)))}
          {/* Always there, so the tools do not move when it is needed. */}
          {role === Role.FIXER &&
            (wrong ? (
              button({ do: "say", kind: CallKind.DIDNT_HELP, tool: wrong.tool }, t("pick.report"))
            ) : (
              <button className="pick" disabled>
                {t("pick.report")}
              </button>
            ))}
        </div>
      </section>
    </>
  );
}, sameBoard);

function Needs({ id, view }: { id: string; view: View }) {
  const names = view.links?.items.filter((l) => l.district === id).map((l) => place(l.need)) ?? [];
  return names.length > 0 && <span className="needs">{t("match.needs", { names: names.join(", ") })}</span>;
}

/** What this role knows about one district. What it may not know never comes. */
function DistrictFacts({ id, view, seconds }: { id: string; view: View; seconds: (until: number) => number }) {
  const symptoms = view.symptoms?.items.filter((s) => s.district === id) ?? [];
  const reading = view.readings?.items.find((r) => r.district === id);
  const log = view.logs?.items.find((l) => l.district === id);
  const attacks = view.attacks?.items.filter((a) => a.district === id) ?? [];
  return (
    <>
      {symptoms.length > 0 && (
        <span className="bubbles">
          {symptoms.map((s) => (
            <q key={s.code}>{named(`symptom.${s.code}`)}</q>
          ))}
        </span>
      )}
      {reading && (
        <small className={reading.codes.length > 0 ? "clue" : "usual"}>
          {reading.codes.map((c) => named(`reading.${c}`)).join(" · ") || t("match.numbers_fine")}
        </small>
      )}
      {view.logs &&
        (log ? (
          <small className="clue">
            {t("match.log_open", { seconds: seconds(log.openUntil) })}:{" "}
            {log.codes.map((c) => named(`log.${c}`)).join(" ") || t("match.log_clean")}
          </small>
        ) : (
          <small className="usual">{t("match.log_closed")}</small>
        ))}
      {attacks.map((a) => (
        <small className="clue" key={a.id + a.need}>
          {named(`attack.${a.id}.name`)}
          {a.need && ` (${place(a.need)})`}
        </small>
      ))}
    </>
  );
}
