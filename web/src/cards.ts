/** The numbers of the game that the guide tells. They come from rules/cards.yaml. */
export interface Cards {
  attacks: readonly { id: string; cost: number }[];
  tools: readonly { id: string; cost: number }[];
  minutes: number;
  start: number;
  energySeconds: number;
  energyMax: number;
  lockSeconds: number;
}

declare const __CARDS__: Cards; // filled in by vite.config.ts

export const cards = __CARDS__;
