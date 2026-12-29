/** One thing that can break: what people notice, the clues, and what helps. */
export interface Case {
  attack: string;
  tools: readonly string[];
  symptom: string;
  readings: readonly string[];
  logs: readonly string[];
}

declare const __CASES__: readonly Case[]; // from rules/cards.yaml, by vite.config.ts

export const cases = __CASES__;
