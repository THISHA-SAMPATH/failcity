import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import en from "../../locales/en.json";
import { App } from "./App";
import { Game, type Socket } from "./game/game";
import "@fontsource-variable/bricolage-grotesque/wght.css";
import "@fontsource/atkinson-hyperlegible/latin-400.css";
import "@fontsource/atkinson-hyperlegible/latin-700.css";
import "./style.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html has no #root element");
}

const address = new URL("/play", location.href);
address.protocol = address.protocol === "https:" ? "wss:" : "ws:";
const game = new Game(() => new WebSocket(address) as Socket, sessionStorage);
game.resume();

document.title = en["app.title"];
createRoot(root).render(
  <StrictMode>
    <App game={game} />
  </StrictMode>,
);
