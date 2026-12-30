/** One thing that can break: what people notice, the clues, and what helps. */
export interface Case {
  attack: string;
  tools: readonly string[];
  symptom: string;
  readings: readonly string[];
  logs: readonly string[];
  /** How long it lasts, if it goes away by itself. */
  seconds?: number;
}

declare const __CASES__: readonly Case[]; // from rules/cards.yaml, by vite.config.ts

export const attacks = __CASES__;
/** Only looking ends the Fog, so there is nothing to repair. */
export const cases = attacks.filter((c) => c.attack !== "fog");
