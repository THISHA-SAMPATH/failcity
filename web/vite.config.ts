import { readFileSync } from "node:fs";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

import type { Cards } from "./src/cards";
import type { Case } from "./src/explore/cases";

// The guide tells the real numbers. Never put the whole file into the website: it
// also holds which district needs which, and most players may not know it.
const [numbers = "", rest = ""] = readFileSync(new URL("../rules/cards.yaml", import.meta.url), "utf8").split("\nattacks:");
const [attacks = "", tools = ""] = rest.split("\ntools:");

function guideNumbers(): Cards {
  const find = (name: string) => {
    const found = new RegExp(`[{ ]${name}: (\\d+)`).exec(numbers)?.[1];
    if (!found) throw new Error(`rules/cards.yaml has no ${name}`);
    return Number(found);
  };
  const list = (text: string) => {
    const items = [...text.matchAll(/^ +- \{id: ([a-z-]+), cost: (\d+)/gm)].map(([, id = "", cost]) => ({ id, cost: Number(cost) }));
    if (items.length === 0 || items.length !== text.match(/^ +- /gm)?.length) throw new Error("rules/cards.yaml has an item without a cost");
    return items;
  };
  return {
    attacks: list(attacks),
    tools: list(tools),
    minutes: find("seconds") / 60,
    start: find("start_population"),
    energySeconds: find("seconds_per_point"),
    energyMax: find("max"),
    lockSeconds: find("wrong_tool_lock_seconds"),
  };
}

// The faults for the games in the 3D city. Those on a road stay away, because a
// road tells who needs whom.
function cityCases(): Case[] {
  const lines = attacks.split("\n").filter((l) => l.includes("target: district"));
  return lines.map((line) => {
    const one = (name: string) => new RegExp(`[{ ]${name}: ([a-z-]+)`).exec(line)?.[1] ?? "";
    const many = (name: string) => new RegExp(` ${name}: \\[([a-z, -]*)\\]`).exec(line)?.[1]?.split(", ") ?? [];
    const lasts = Number(/ duration_seconds: (\d+)/.exec(line)?.[1]);
    return { ...(lasts > 0 && { seconds: lasts }), attack: one("id"), tools: many("fixed_by"), symptom: one("symptom"), readings: many("readings"), logs: many("logs") };
  });
}

export default defineConfig({
  plugins: [react()],
  define: { __CARDS__: JSON.stringify(guideNumbers()), __CASES__: JSON.stringify(cityCases()) },
  server: {
    host: "127.0.0.1",
    // locales/ sits beside web/ because the servers will read it too.
    fs: { allow: [".", "../locales"] },
  },
  // The page may only load files, so nothing is written into the code or styles.
  // The 3D city is one big file on purpose: only those who open it load it.
  build: { assetsInlineLimit: 0, chunkSizeWarningLimit: 700 },
  // No test waits for real time, so a slow one only means a busy computer.
  test: { include: ["src/**/*.test.{ts,tsx}"], environment: "node", testTimeout: 20_000 },
});
