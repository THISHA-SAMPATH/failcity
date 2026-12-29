import { CallKind, Role, State, type Room } from "../gen/failcity/v1/game_pb";

export const roles = [Role.WATCHER, Role.DETECTIVE, Role.FIXER, Role.PLANNER, Role.TRICKSTER, Role.TIMER] as const;

const roleIds: Record<Role, string> = {
  [Role.UNSPECIFIED]: "",
  [Role.WATCHER]: "watcher",
  [Role.DETECTIVE]: "detective",
  [Role.FIXER]: "fixer",
  [Role.PLANNER]: "planner",
  [Role.TRICKSTER]: "trickster",
  [Role.TIMER]: "timer",
};
export const roleId = (r: Role) => roleIds[r];
export const isBreaker = (r: Role) => r >= Role.PLANNER;

export function myRole(room: Room): Role {
  return room.seats.find((s) => s.nickname !== "" && s.nickname === room.you)?.role ?? Role.UNSPECIFIED;
}

export const callIds: Record<CallKind, string> = {
  [CallKind.UNSPECIFIED]: "",
  [CallKind.USE_TOOL]: "use-tool",
  [CallKind.LOOK_AT]: "look-at",
  [CallKind.FALSE_ALARM]: "false-alarm",
  [CallKind.DIDNT_HELP]: "didnt-help",
  [CallKind.STRIKE]: "strike",
};

/** Each state has a word, a shape and a colour, so nobody needs the colour. */
export const states: Record<State, { id: string; shape: string }> = {
  [State.UNSPECIFIED]: { id: "working", shape: "●" },
  [State.WORKING]: { id: "working", shape: "●" },
  [State.SLOW]: { id: "slow", shape: "◐" },
  [State.DOWN]: { id: "down", shape: "✕" },
};
