import { useEffect, useRef, useState } from "react";

import { t } from "../text";
import { describe, read, today, untilNext, yesterday, type Result } from "./daily";
import { Causes, Stars } from "./RescuePanel";
import { stars, type Rescue } from "./rescue";
import { hand, type Handed } from "./share";

/** The Daily Disaster before and after its city: today's result, or the way in. */
export function Daily({ game, practice, onPlay, onClose }: { game: Rescue | undefined; practice: boolean; onPlay: () => void; onClose: () => void }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => { setNow(new Date()); }, 1000);
    return () => { clearInterval(timer); };
  }, []);
  const day = today(now);
  const last = read(localStorage);
  const played = last?.day === day;
  const { h, m } = untilNext(now);
  const won = game?.end === "won";
  return (
    <>
      <div role="status">
        {game ? (
          <>
            <h2>{t(won ? "rescue.won" : "rescue.lost")} {won && <Stars count={stars(game)} />}</h2>
            {practice && <p>{t("daily.practiced")}</p>}
          </>
        ) : (
          <>
            <h2>{t("daily.title")}</h2>
            <p>{played ? t(last.end ? "daily.done" : "daily.early") : t("daily.how")}</p>
            {last?.day === yesterday(day) && <p>{t("daily.keep", { n: last.streak })}</p>}
          </>
        )}
      </div>
      {last?.end && (played || game) && <Shared result={last} />}
      {game && <ul className="clues"><Causes game={game} /></ul>}
      {played && <p>{t("daily.next", { h, m })}</p>}
      <div className="alarms">
        <button className={played ? "" : "next"} onClick={onPlay}>{t(played ? "daily.practice" : "daily.play")}</button>
        <button onClick={onClose}>{t("rescue.look")}</button>
      </div>
    </>
  );
}

function Shared({ result }: { result: Result }) {
  const [handed, setHanded] = useState<Handed>();
  const words = useRef<HTMLPreElement>(null);
  const text = describe(result);
  const share = async () => {
    const how = await hand(text, navigator, matchMedia("(pointer: coarse)").matches);
    if (how === "byhand" && words.current) getSelection()?.selectAllChildren(words.current);
    setHanded(how);
  };
  return (
    <div className="shared">
      <pre ref={words}>{text}</pre>
      <button className="next" onClick={() => { void share(); }}>{t("daily.share")}</button>
      <span role="status">{handed === "copied" ? t("daily.copied") : handed === "byhand" ? t("daily.byhand") : ""}</span>
    </div>
  );
}
