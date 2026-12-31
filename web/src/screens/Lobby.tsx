import { useState } from "react";

import type { Game, Request } from "../game/game";
import { isBreaker, myRole, roleId } from "../game/roles";
import { Role, type Room, type Rulebook, type Seat } from "../gen/failcity/v1/game_pb";
import { named, t } from "../text";
import { Guide } from "./Guide";

export function Lobby({ game, room, code, rulebook }: { game: Game; room: Room; code: string; rulebook: Rulebook }) {
  const [no, setNo] = useState("");
  const host = room.host === room.you;
  const mine = myRole(room);
  const ask = async (r: Request) => {
    const reason = await game.ask(r);
    setNo(reason && named(`refused.${reason}`));
  };
  // The server takes them all at once, so the others are sent along.
  const settings = (change: { beginner?: boolean; botLevel?: string; storm?: boolean }) =>
    void ask({ case: "settings", value: { beginner: room.beginner, botLevel: room.botLevel, storm: room.storm, ...change } });
  const who = (s: Seat) => {
    if (!s.nickname) return t("room.free");
    if (s.role === mine) return t("room.you");
    return s.bot ? t("room.away", { name: s.nickname }) : s.nickname;
  };
  const team = (breakers: boolean) => (
    <section className={breakers ? "team breakers" : "team keepers"}>
      <h2>{t(breakers ? "team.breakers" : "team.keepers")}</h2>
      <p>{t(breakers ? "goal.breakers" : "goal.keepers", { people: "5,000" })}</p>
      {room.seats
        .filter((s) => isBreaker(s.role) === breakers)
        .map((s) => (
          <button
            key={s.role}
            className="seat"
            aria-pressed={s.role === mine}
            disabled={s.nickname !== "" && s.role !== mine}
            onClick={() => void ask({ case: "pickSeat", value: { role: s.role === mine ? Role.UNSPECIFIED : s.role } })}
          >
            <b>{named(`role.${roleId(s.role)}`)}</b> <span>{who(s)}</span>
            <small>{named(`job.${roleId(s.role)}`)}</small>
          </button>
        ))}
    </section>
  );
  return (
    <>
      <h1>
        {t("room.title", { code: "" })}
        <strong className="code">{code}</strong>
      </h1>
      <p>{t("room.share")}</p>
      <Guide />
      <div className="teams">
        {team(false)}
        {team(true)}
      </div>
      {room.standing.length > 0 && <p>{t("room.standing", { names: room.standing.join(", ") })}</p>}
      <div className="settings">
        <label>
          {t("room.bots")}{" "}
          <select value={room.botLevel} disabled={!host} onChange={(e) => { settings({ botLevel: e.target.value }); }}>
            {rulebook.botLevels.map((l) => (
              <option key={l} value={l}>
                {named(`bots.${l}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("room.energy")}{" "}
          <select
            value={room.beginner ? "beginner" : "normal"}
            disabled={!host}
            onChange={(e) => { settings({ beginner: e.target.value === "beginner" }); }}
          >
            <option value="normal">{t("room.energy.normal")}</option>
            <option value="beginner">{t("room.energy.beginner")}</option>
          </select>
        </label>
        {room.canStorm && (
          <label>
            {t("room.storm")}{" "}
            <select value={room.storm ? "on" : "off"} disabled={!host} onChange={(e) => { settings({ storm: e.target.value === "on" }); }}>
              <option value="off">{t("room.storm.off")}</option>
              <option value="on">{t("room.storm.on")}</option>
            </select>
          </label>
        )}
      </div>
      {room.canStorm && <p><small>{t("room.storm.about")}</small></p>}
      <p role="status">{no}</p>
      {host ? (
        <button className="main" onClick={() => void ask({ case: "start", value: {} })}>
          {t("room.start")}
        </button>
      ) : (
        <p>{t("room.wait", { name: room.host })}</p>
      )}
      <button onClick={() => void ask({ case: "leave", value: {} })}>{t("room.leave")}</button>
    </>
  );
}
