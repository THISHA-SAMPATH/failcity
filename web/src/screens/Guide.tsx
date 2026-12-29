import { useEffect, useRef, useState, type ReactNode } from "react";

import { cards } from "../cards";
import { isBreaker, roleId, roles } from "../game/roles";
import type { Role } from "../gen/failcity/v1/game_pb";
import { named, t, type TextKey } from "../text";

const goal = "5,000";
const goalOf = (breakers: boolean) => t(breakers ? "goal.breakers" : "goal.keepers", { people: goal });

/** A button and the window that it opens. The words exist only while it is open. */
function Window({ button, title, className, children }: { button: ReactNode; title: string; className: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const close = () => { setOpen(false); };
  return (
    <>
      <button className={className} aria-label={title} onClick={() => { setOpen(true); }}>
        {button}
      </button>
      {open && (
        // A tap beside the window closes it, because a match goes on behind it.
        <dialog ref={dialog} className="guide" aria-label={title} onClose={close} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
          <div>
            <div className="guide-top">
              <h1>{title}</h1>
              <button onClick={close}>{t("guide.close")}</button>
            </div>
            {children}
          </div>
        </dialog>
      )}
    </>
  );
}

function Items({ kind, items }: { kind: "attack" | "tool"; items: readonly { id: string; cost: number }[] }) {
  return (
    <ul className="items">
      {items.map(({ id, cost }) => (
        <li key={id} data-item={kind}>
          <b>{named(`${kind}.${id}.name`)}</b> <span className="price">{t("match.cost", { cost })}</span>
          <p>{named(`${kind}.${id}.effect`)}</p>
          <small>{t("guide.real_name", { name: named(`${kind}.${id}.real_name`) })}</small>
        </li>
      ))}
    </ul>
  );
}

const steps: TextKey[] = ["guide.step.pick", "guide.step.place", "guide.step.energy"];
const tips: TextKey[] = ["guide.tip.talk", "guide.tip.look", "guide.tip.together", "guide.tip.people", "guide.tip.bots"];

/**
 * How to play. It tells what each card and tool does, but not which belong
 * together or which district needs which: finding that out is the game.
 */
export function Guide() {
  const numbers = {
    minutes: cards.minutes,
    start: cards.start.toLocaleString("en"),
    seconds: cards.energySeconds,
    max: cards.energyMax,
    lock: cards.lockSeconds,
  };
  const team = (breakers: boolean) => (
    <section className={breakers ? "team breakers" : "team keepers"}>
      <h3>{t(breakers ? "team.breakers" : "team.keepers")}</h3>
      <p>{goalOf(breakers)}</p>
      <dl>
        {roles.filter((r) => isBreaker(r) === breakers).map((r) => (
          <div key={r}>
            <dt>{named(`role.${roleId(r)}`)}</dt>
            <dd>{named(`job.${roleId(r)}`)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
  return (
    <Window button={t("guide.open")} title={t("guide.open")} className="how">
      <h2>{t("guide.goal")}</h2>
      <p>{t("guide.goal.text", numbers)}</p>
      <h2>{t("guide.turn")}</h2>
      <ol>
        {steps.map((s) => <li key={s}>{t(s, numbers)}</li>)}
      </ol>
      <h2>{t("guide.roles")}</h2>
      <p>{t("guide.roles.text")}</p>
      <div className="teams">
        {team(false)}
        {team(true)}
      </div>
      <h2>{t("guide.tools")}</h2>
      <Items kind="tool" items={cards.tools} />
      <h2>{t("guide.cards")}</h2>
      <Items kind="attack" items={cards.attacks} />
      <h2>{t("guide.tips")}</h2>
      <ul className="tips">
        {tips.map((s) => <li key={s}>{t(s, numbers)}</li>)}
      </ul>
    </Window>
  );
}

/** The short form for a player in a match, who has no time to read. */
export function Help({ role }: { role: Role }) {
  const id = roleId(role);
  return (
    <Window button="?" title={t("guide.help", { role: named(`role.${id}`) })} className="help">
      <p>{goalOf(isBreaker(role))}</p>
      <p>{named(`job.${id}`)}</p>
      <p>{named(`tip.${id}`)}</p>
      <p>{t("match.hint")}</p>
    </Window>
  );
}
