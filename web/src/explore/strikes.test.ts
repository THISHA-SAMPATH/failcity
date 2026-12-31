import { expect, test } from "vitest";

import { cards } from "../cards";
import { drawn } from "./strikes";

test("every attack in the cards can be seen", () => {
  expect([...drawn].sort()).toEqual(cards.attacks.map((a) => a.id).sort());
});
