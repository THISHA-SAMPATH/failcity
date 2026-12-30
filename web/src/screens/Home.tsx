import { create } from "@bufbuild/protobuf";
import { useState, type ComponentType } from "react";

import type { Game, GameState } from "../game/game";
import type { Way } from "../explore/Explore";
import { CityArt } from "../city/CityArt";
import { DistrictsSchema, State } from "../gen/failcity/v1/game_pb";
import { named, t } from "../text";
import { Guide } from "./Guide";
import { Sky } from "./Sky";

// A quiet evening, before anything fails.
const evening = create(DistrictsSchema, {
  items: ["power", "exchange", "hospital", "water", "metro"].map((id) => ({ id, state: State.WORKING })),
});
const picture = { subscribe: () => () => undefined, view: () => ({ tick: 0, districts: evening }) };

type City = ComponentType<{ way: Way; onClose: () => void; onFail: () => void }>;

export function Home({ game, state }: { game: Game; state: GameState }) {
  const [explore, setExplore] = useState<{ City?: City; way?: Way; say: "" | "explore.loading" | "explore.failed" }>({ say: "" });
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const busy = state.link !== "off";
  // The 3D part is bigger than the rest of the game, so only those who want to
  // walk through the city load it.
  const open = (way: Way) => {
    setExplore({ say: "explore.loading" });
    import("../explore/Explore").then(
      ({ Explore }) => { setExplore({ City: Explore, way, say: "" }); },
      () => { setExplore({ say: "explore.failed" }); },
    );
  };
  if (explore.City) {
    return <explore.City way={explore.way ?? "look"} onClose={() => { setExplore({ say: "" }); }} onFail={() => { setExplore({ say: "explore.failed" }); }} />;
  }
  return (
    <main className="page">
      <div className="stage skyline" aria-hidden="true">
        <Sky passed={0.3} lit={1} />
        <div className="city">
          {evening.items.map((d) => (
            <span key={d.id} className="art" data-art={d.id} />
          ))}
        </div>
        <CityArt source={picture} />
      </div>
      <h1 className="logo">{t("app.title")}</h1>
      <p>{t("app.tagline")}</p>
      <div className="doors">
        <button className="next" disabled={explore.say === "explore.loading"} onClick={() => { open("daily"); }}>
          {t("daily.title")}
        </button>
        <button className="next" disabled={explore.say === "explore.loading"} onClick={() => { open("rescue"); }}>
          {t("rescue.title")}
        </button>
        <button className="next" disabled={explore.say === "explore.loading"} onClick={() => { open("breaker"); }}>
          {t("breaker.title")}
        </button>
        <button disabled={explore.say === "explore.loading"} onClick={() => { open("look"); }}>
          {t("explore.open")}
        </button>
        <Guide />
      </div>
      <p role="status">{explore.say && t(explore.say)}</p>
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
