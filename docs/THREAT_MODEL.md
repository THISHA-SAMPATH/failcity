# Threat model

## What we protect

- What each role may not know: the other team's hand, energy, attacks and calls.
- A player's seat, and the fairness of the match.
- Players' addresses and nicknames.

## Who might attack

- A player with a changed browser.
- A visitor who guesses codes or floods the server.
- Another website that is open in a player's browser.

## Trust boundaries

- Nothing from a browser is trusted.
- The match server trusts the gateway. Only the gateway may be able to reach it.

## Threats and defences

- **Seeing hidden facts:** the rules leave them out, and the message for each role is filled in separately. A test reads all traffic to the Keepers.
- **Acting for someone else:** the role comes from the seat, never from the message. A seat is taken back only with its secret token.
- **Repeating old messages:** each request has an id and counts once.
- **Sending odd text:** ids are compared with the rulebook before they reach the rules or the log.
- **Guessing or flooding:** see the limits in `DECISIONS.md`.
- **Other websites:** the gateway refuses pages from origins that are not listed.
- **Injected scripts:** the website may run only its own files, and names are shown as text.
- **Reading the log:** it holds nicknames, cards and seeds, so only the match server reaches NATS, on the same computer. Seat tokens are stored as a hash. A room is deleted when it closes, and anything left behind after a day.
- **Asking for a room before joining:** the gateway checks that a code has six allowed letters before it goes into a header, and the match server checks it again before it asks NATS. Questions count against the same limit as wrong codes, and only the gateway sees the answer.
- **Privacy:** the match server gets a keyed hash instead of the address. Neither addresses nor nicknames are logged.

## Accepted risks

- Any host can let the Storm kill a server once in each match. That interrupts every match on that server for about 3 seconds. So `STORM` stays off online until we decide who may choose it.
- NATS has no password yet, because it listens on 127.0.0.1 only. It needs one before it goes online.
- Teammates or opponents can share what they see outside the game.
- Behind a proxy every player would seem to have the proxy's address. The gateway must read the proxy's header before it goes online.
