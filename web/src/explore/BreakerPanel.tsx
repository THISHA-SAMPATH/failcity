import { cards } from "../cards";
import { named, t } from "../text";
import { affords, seconds, stars, type Raid } from "./breaker";
import { Stars } from "./RescuePanel";

/** The cards of the Breaker, and what the last attack was. */
export function Attacks({ raid, place, picked, denied, onPick }: { raid: Raid; place: string; picked: string; denied: boolean; onPick: (attack: string) => void }) {
  const last = raid.played.at(-1);
  const energy = Math.floor(raid.energy);
  return (
    <>
      <div role="status">
        {denied ? (
          <p>{t("breaker.denied")}</p>
        ) : picked ? (
          <p>{named(`breaker.tip.${picked}`)} <b>{t("breaker.target")}</b></p>
        ) : last ? (
          <p><b>{t("breaker.hit", { place: named(`district.${last.place}`), attack: named(`attack.${last.attack}.name`) })}</b> {named(`breaker.see.${last.attack}`)} {t("breaker.real", { real: named(`attack.${last.attack}.real_name`) })}</p>
        ) : (
          <p>{t("breaker.pick")}</p>
        )}
      </div>
      <div className="energy">
        <b>{t("breaker.energy", { n: energy })}</b>
        <div role="meter" aria-label={t("breaker.meter")} aria-valuemin={0} aria-valuemax={cards.energyMax} aria-valuenow={energy}>
          {Array.from({ length: cards.energyMax }, (_, i) => <i key={i} className={i < energy ? "full" : ""} />)}
        </div>
      </div>
      <div className="tools-here attacks">
        {raid.hand.map((id) => (
          <button key={id} disabled={!affords(raid, id)} aria-pressed={place ? undefined : id === picked} onClick={() => { onPick(id); }}>
            <b>{named(`attack.${id}.name`)} <span className="price">{cards.attacks.find((a) => a.id === id)?.cost}</span></b>
            <small>{named(`breaker.tip.${id}`)}</small>
          </button>
        ))}
      </div>
    </>
  );
}

export function RaidEnd({ raid, onPlay, onClose }: { raid: Raid; onPlay: (level: number) => void; onClose: () => void }) {
  const won = raid.end === "won";
  const used = [...new Set(raid.played.map((p) => p.attack))];
  return (
    <>
      <div role="status">
        <h2>{t(won ? "breaker.won" : "breaker.lost")} {won && <Stars count={stars(raid)} />}</h2>
        <p>{won ? t("breaker.fast", { s: Math.round(raid.time) }) : t("breaker.stayed", { n: Math.round(raid.people).toLocaleString("en"), s: seconds })}</p>
        {used.length > 0 && <p>{t("breaker.used")}</p>}
        <ul className="clues used">
          {used.map((id) => <li key={id}><b>{named(`attack.${id}.name`)}:</b> {named(`attack.${id}.real_name`)}</li>)}
        </ul>
      </div>
      <div className="alarms">
        {won && <button className="next" onClick={() => { onPlay(raid.level + 1); }}>{t("rescue.next")}</button>}
        <button className={won ? "" : "next"} onClick={() => { onPlay(raid.level); }}>{t("rescue.again")}</button>
        <button onClick={onClose}>{t("rescue.close")}</button>
      </div>
    </>
  );
}
