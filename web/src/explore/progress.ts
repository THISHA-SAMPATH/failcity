export type Kept = Pick<Storage, "getItem" | "setItem">;

/** The best stars of each level of a game that was won, from level 1 on. */
export function read(storage: Kept, key: string): number[] {
  try {
    const all: unknown = JSON.parse(storage.getItem(key) ?? "[]");
    return Array.isArray(all) && all.every((x) => x === 1 || x === 2 || x === 3) ? (all as number[]) : [];
  } catch {
    return []; // no storage, or somebody else wrote it
  }
}

export function save(storage: Kept, key: string, level: number, stars: number) {
  const all = read(storage, key);
  if (level > all.length + 1) return;
  all[level - 1] = Math.max(all[level - 1] ?? 0, stars);
  try {
    storage.setItem(key, JSON.stringify(all));
  } catch {
    // A private window may have no room. The game goes on without it.
  }
}
