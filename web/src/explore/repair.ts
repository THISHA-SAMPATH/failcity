export type Repair = "pull" | "turn" | "push";

/** What the hands do for each tool. */
export const repairs: Record<string, Repair> = {
  restart: "pull",
  "circuit-breaker": "pull",
  "roll-back": "turn",
  "queue-limit": "turn",
  "add-servers": "push",
  "renew-badge": "push",
};

const way = 190; // pixels for the whole way of a lever or a slider
const turns = 1.25; // round trips of a wheel

/**
 * How far a repair is, from 0 to 1, after a finger has moved. The last place of
 * the finger is given from the middle of the thing.
 */
export function advance(kind: Repair, now: number, dx: number, dy: number, at: { x: number; y: number }): number {
  let by = kind === "pull" ? dy / way : dx / way;
  if (kind === "turn") {
    const far = Math.max(30, Math.hypot(at.x, at.y));
    // Only the part that goes around the middle turns it.
    by = (at.x * dy - at.y * dx) / (far * far) / (2 * Math.PI * turns);
  }
  return Math.min(1, Math.max(0, now + by));
}
