import { useEffect, useState, useSyncExternalStore } from "react";

import { firstLook, load3D } from "./city/look";
import type { Game } from "./game/game";
import { myRole } from "./game/roles";
import { Phase, Role } from "./gen/failcity/v1/game_pb";
import { Home } from "./screens/Home";
import { Lobby } from "./screens/Lobby";
import { Match } from "./screens/Match";
import { Result } from "./screens/Result";
import { Storm } from "./screens/Storm";
import { Soundscape } from "./sound/soundscape";
import { t } from "./text";

export function App({ game }: { game: Game }) {
  const state = useSyncExternalStore(game.subscribe, game.get, game.get);
  const [sound] = useState(() => new Soundscape(game, localStorage));
  useEffect(() => sound.start(), [sound]);
  const { room, view, rulebook } = state;
  const inside = room !== undefined;
  // It is ready when the match begins. If it fails, the match tries again.
  useEffect(() => {
    if (inside && firstLook(localStorage) === "3d") load3D().catch(() => undefined);
  }, [inside]);
  if (!room || !rulebook) {
    return <Home game={game} state={state} />;
  }
  const report = room.stormReport;
  const lost = state.link !== "on" && !(report && !report.over) && (
    <p className="banner" role="alert">
      {t("link.lost")}
    </p>
  );
  const role = myRole(room);
  if (room.phase === Phase.PLAYING && view && role !== Role.UNSPECIFIED) {
    return (
      <>
        {lost}
        {report && <Storm report={report} />}
        <Match key={role} game={game} sound={sound} role={role} room={room} view={view} rulebook={rulebook} calls={state.calls} />
      </>
    );
  }
  return (
    <main className="page">
      {lost}
      {(room.phase === Phase.OVER || state.questions) && (
        <Result game={game} room={room} role={role} view={view} questions={state.questions} />
      )}
      {room.phase === Phase.LOBBY && <Lobby game={game} room={room} code={state.code} rulebook={rulebook} />}
    </main>
  );
}
