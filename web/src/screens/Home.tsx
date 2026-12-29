import { useState } from "react";

import type { Game, GameState } from "../game/game";
import { named, t } from "../text";

export function Home({ game, state }: { game: Game; state: GameState }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const busy = state.link !== "off";
  return (
    <main className="page">
      <h1>{t("app.title")}</h1>
      <p>{t("app.tagline")}</p>
      {state.notice && (
        <p className="banner" role="alert">
          {named(state.notice)}
        </p>
      )}
      <label className="field">
        {t("home.nickname")}
        <input value={name} maxLength={16} autoComplete="off" onChange={(e) => { setName(e.target.value); }} />
      </label>
      <button className="main" disabled={busy || !name.trim()} onClick={() => { game.createRoom(name); }}>
        {busy ? t("home.joining") : t("home.create")}
      </button>
      <form
        className="join"
        onSubmit={(e) => {
          e.preventDefault();
          game.joinRoom(code, name);
        }}
      >
        <p>{t("home.or")}</p>
        <label className="field">
          {t("home.code")}
          <input
            className="code"
            value={code}
            maxLength={6}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            onChange={(e) => { setCode(e.target.value.toUpperCase()); }}
          />
        </label>
        <button disabled={busy || !name.trim() || code.trim().length < 6}>{t("home.join")}</button>
      </form>
    </main>
  );
}
