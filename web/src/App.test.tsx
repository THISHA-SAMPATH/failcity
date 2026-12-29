import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import en from "../../locales/en.json";
import { App } from "./App";

test("the page renders its title from the locale file", () => {
  expect(renderToStaticMarkup(<App />)).toContain(`<h1>${en["app.title"]}</h1>`);
});
