import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import en from "../../locales/en.json";
import { App } from "./App";

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html has no #root element");
}

document.title = en["app.title"];
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
