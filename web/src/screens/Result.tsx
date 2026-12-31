import { useState } from "react";

import type { Game } from "../game/game";
import { isBreaker } from "../game/roles";
import { Phase, type Role, type Room, type View } from "../gen/failcity/v1/game_pb";
import { named, t } from "../text";
import { seconds } from "./Storm";

interface Props {
  game: Game;
  room: Room;
  role: Role;
  view: View | undefined;
  questions: boolean;
}

export function Result({ game, room, role, view, questions }: Props) {
  const [fun, setFun] = useState(0);
  const [again, setAgain] = useState<boolean>();
  const [no, setNo] = useState("");
  const fell = view?.outcome === "breakers-win";
  const storm = room.stormReport;
  const people = (view?.people ?? 0).toLocaleString("en");

  const send = async () => {
    const reason = await game.ask({ case: "feedback", value: { fun, playAgain: again ?? false } });
    if (reason === "" || reason === "answered-before") {
      game.answered();
    } else {
      setNo(named(`refused.${reason}`));
    }
  };

  return (
    <section className="result">
      {view && room.phase === Phase.OVER && (
        <>
          <h1>{t(fell === isBreaker(role) ? "end.won" : "end.lost")}</h1>
          <p>{t(fell ? "end.breakers" : "end.keepers", { people })}</p>
          {storm?.over && <p>{storm.milliseconds > 0 ? t("storm.result", { seconds: seconds(storm) }) : t("storm.result_untimed")}</p>}
        </>
      )}
      {questions ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <fieldset>
            <legend>{t("end.fun")}</legend>
            <small>{t("end.fun_low")}</small>
            <div className="choices">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n}>
                  <input type="radio" name="fun" checked={fun === n} onChange={() => { setFun(n); }} />
                  {n}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t("end.again")}</legend>
            <div className="choices">
              {[true, false].map((yes) => (
                <label key={String(yes)}>
                  <input type="radio" name="again" checked={again === yes} onChange={() => { setAgain(yes); }} />
                  {t(yes ? "end.yes" : "end.no")}
                </label>
              ))}
            </div>
          </fieldset>
          <button className="main" disabled={fun === 0 || again === undefined}>
            {t("end.send")}
          </button>
        </form>
      ) : (
        <p>{t("end.thanks")}</p>
      )}
      <p role="status">{no}</p>
      {room.phase === Phase.OVER && (
        <>
          {room.host === room.you ? (
            <button onClick={() => void game.ask({ case: "rematch", value: {} })}>{t("end.back")}</button>
          ) : (
            <p>{t("end.wait", { name: room.host })}</p>
          )}
          <button onClick={() => void game.ask({ case: "leave", value: {} })}>{t("room.leave")}</button>
        </>
      )}
    </section>
  );
}
