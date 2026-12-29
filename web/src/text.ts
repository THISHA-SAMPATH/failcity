import en from "../../locales/en.json";

export type TextKey = keyof typeof en;

const words: Record<string, string> = en;

/** Looks up a text and fills in its {places}. */
export function t(key: TextKey, places: Record<string, string | number> = {}): string {
  return Object.entries(places).reduce((s, [name, v]) => s.replaceAll(`{${name}}`, String(v)), en[key]);
}

/** Like t, for keys that end in an id from the server. */
export function named(key: string): string {
  return words[key] ?? key;
}
