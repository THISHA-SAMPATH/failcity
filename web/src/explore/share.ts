/** What a browser may offer. Without https it offers neither. */
export interface Ways {
  share?: (data: { text: string }) => Promise<void>;
  clipboard?: { writeText: (text: string) => Promise<void> };
}

export type Handed = "shared" | "copied" | "byhand";

/** Hands a text to the player's other apps, or leaves it to them to copy it. */
export async function hand(text: string, ways: Ways, touch: boolean): Promise<Handed> {
  if (touch && ways.share) {
    try {
      await ways.share({ text });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "shared"; // changed their mind
    }
  }
  try {
    if (!ways.clipboard) return "byhand";
    await ways.clipboard.writeText(text);
    return "copied";
  } catch {
    return "byhand";
  }
}
