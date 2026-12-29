import { equals } from "@bufbuild/protobuf";

import { isJump } from "../city/scene";
import { isBreaker, myRole } from "../game/roles";
import type { GameState } from "../game/game";
import { HeardCallSchema, Phase, State, type HeardCall } from "../gen/failcity/v1/game_pb";

export type Sound =
  | "start"
  | "power-out"
  | "power-back"
  | "down"
  | "slow"
  | "back"
  | "murmur"
  | "strike"
  | "fixed"
  | "wrong"
  | "look"
  | "call"
  | "last-minute"
  | "won"
  | "lost";

export interface Cue {
  sound: Sound;
  district?: string;
}

type Heard = Pick<GameState, "room" | "view" | "calls" | "rulebook">;

/** What a player hears between two pictures. It is made of nothing else, so it
 * can never tell more than the player's own view. */
export function cuesOf(old: Heard, now: Heard): Cue[] {
  if (!now.room || !old.room) return [];
  const role = myRole(now.room);
  if (now.room.phase === Phase.OVER) {
    if (old.room.phase !== Phase.PLAYING) return [];
    return [{ sound: (now.view?.outcome === "breakers-win") === isBreaker(role) ? "won" : "lost" }];
  }
  if (now.room.phase !== Phase.PLAYING || !now.view) return [];
  if (old.room.phase === Phase.LOBBY) return [{ sound: "start" }];
  if (!old.view || isJump(old.view, now.view)) return [];

  const cues: Cue[] = [];
  const add = (sound: Sound, district?: string) => {
    cues.push(district === undefined ? { sound } : { sound, district });
  };
  const before = old.view;
  const view = now.view;

  const changed = new Set<string>();
  for (const d of view.districts?.items ?? []) {
    const was = before.districts?.items.find((x) => x.id === d.id)?.state;
    if (was === undefined || was === d.state) continue;
    changed.add(d.id);
    if (d.id === "power" && d.state === State.DOWN) add("power-out", d.id);
    else if (d.id === "power" && was === State.DOWN) add("power-back", d.id);
    else add(d.state === State.DOWN ? "down" : d.state === State.SLOW ? "slow" : "back", d.id);
  }
  // A new complaint is news only where nothing else was heard.
  for (const s of view.symptoms?.items ?? []) {
    const known = before.symptoms?.items.some((x) => x.district === s.district && x.code === s.code);
    if (!known && !changed.has(s.district)) add("murmur", s.district);
  }
  for (const a of view.attacks?.items ?? []) {
    const known = before.attacks?.items.some((x) => x.id === a.id && x.district === a.district && x.need === a.need);
    if (!known) add("strike", a.district);
  }
  for (const r of view.results?.items ?? []) {
    if (before.results?.items.some((x) => x.tick === r.tick && x.tool === r.tool && x.district === r.district)) continue;
    add(r.result === "wrong-tool" ? "wrong" : r.result === "logs-opened" ? "look" : "fixed", r.district);
  }
  if (now.calls !== old.calls) {
    // By content, because a full picture brings the old calls again.
    const known = (c: HeardCall) => old.calls.some((x) => equals(HeardCallSchema, x, c));
    if (now.calls.some((c) => c.from !== role && !known(c))) add("call");
  }
  const minute = 60 * (now.rulebook?.ticksPerSecond ?? 10);
  const left = (v: typeof view) => (v.endTick ?? 0) - (v.tick ?? 0);
  if (left(before) > minute && left(view) <= minute) add("last-minute");
  return cues;
}

/** How loud each district sings in the hum. Without power there is no hum. */
export function humOf({ room, view }: Heard): Record<string, number> {
  const districts = view?.districts?.items ?? [];
  const silent = room?.phase !== Phase.PLAYING || districts.some((d) => d.id === "power" && d.state === State.DOWN);
  return Object.fromEntries(
    districts.map((d) => [d.id, silent || d.state === State.DOWN ? 0 : d.state === State.SLOW ? 0.4 : 1]),
  );
}
