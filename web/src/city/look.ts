import type { Kept } from "../explore/progress";

/** How a player sees the city in a match. */
export type Look = "3d" | "simple";

const key = "failcity.look";

export function chosen(storage: Kept): Look | undefined {
  const x = storage.getItem(key);
  return x === "3d" || x === "simple" ? x : undefined;
}

export function choose(storage: Kept, look: Look) {
  storage.setItem(key, look);
}

/** Asks for the graphics that the 3D city needs, and gives them back. */
function graphics(fast: boolean): boolean {
  const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: fast });
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return gl !== null;
}

export const can3D = () => graphics(false);

/** Without a choice, only a device with its own graphics chip starts in 3D. */
export const firstLook = (storage: Kept): Look => chosen(storage) ?? (graphics(true) ? "3d" : "simple");

/** The 3D part is big, so only those who will see it load it. */
export const load3D = () => import("../explore/explorer");
