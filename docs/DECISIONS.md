# Decisions

## Match rules

Numbers and codes are in `rules/cards.yaml`. Words are in `locales/en.json`.

**Faults**
- The worst state on a district counts. Each fault needs its own fix, and one tool use fixes the oldest fault it fits.
- Only a Down neighbour does harm. Each need has its own buffer, which is full again as soon as that need returns.
- Failure and recovery move one link per tick, so Power returns before Water, and Water before Hospital.
- Slow road and Cut the cable hit a link and show on the district that depends on it. Only the Planner is dealt them.
- Slow leak starts with 10 s Down, then 50 s running. Echo is Down beside any fault except Fog.
- The same attack cannot be active twice on one target.

**Chains**
- Timed faults last 5 s longer. For the others, the right tool takes 5 s longer and damage goes on meanwhile.
- An attack joins one chain at most. It still counts if it was fixed inside the 3 s window.

**Cards, tools and energy**
- Each Breaker holds 4 different cards. A played card is replaced after 4 s. The Trickster always gets Fog back.
- The energy timer stops at 10. Beginner speed applies to both teams.
- A wrong tool is locked for the whole city. Look closer is never wrong and never says that it cleared Fog.
- A correct tool on a fault already under repair costs its energy. Refusing it for free would reveal that it fits.

**What players know**
- Events are the full server record and are never sent to players. Players learn results only through their role's view.
- Refusals use only facts that the player can already see.
- A fake copies what the real attack would show in its first 20 s, but does no harm and leaves readings and logs clean.

**The end**
- Exactly 5,000 people left is a Keeper win. Commands on the last tick count.
- People return only while all five districts are Working, even if Fog is active.

**To check in the player test**
- Each symptom belongs to one attack. A player who learns all ten could name the fix without readings or logs.
- Time the real repairs. In trials of 1,000 normal bot matches, Keepers won 93.8% when a repair took 20 s on average, 54.2% at 24 s and 13.7% at 28 s.

## Bots and balance

- A bot gets only its own role's view, the printed rules and its teammates' calls. The printed rules leave out the links, because only two roles may know them.
- Teams talk in five fixed calls: use a tool, look at a district, false alarm, that didn't help, and strike. They arrive after a short delay.
- Bot speeds in `rules/bots.yaml` were chosen before any match was played and not adjusted to reach the target. The player test decides what is realistic.
- A long match uses nearly every card, so "in 60% of wins" would fail them all. The target is instead that Breakers win at most 60% of the matches in which a card is played more often per minute than usual.
- "Decided by 2:00" means that the people left at that moment point to one winner at least 95% of the time.
- `docs/balance.csv` keeps a summary. The command in `docs/BALANCE.md` repeats it exactly.

## Servers

- `go.yaml.in/yaml/v3` reads the card file, because Go has no YAML parser of its own.
- People are counted in whole thousandths, because floats could differ between machines.
- The gateway holds connections and limits. The match server holds rooms and decides what each player may see, so the gateway never has a whole match. They talk over the same messages as the browser.
- `github.com/coder/websocket` replaces writing the WebSocket protocol by hand. Go has none of its own.
- One goroutine owns each room. A match that falls more than 2 s behind goes on from where it was, because nobody could act meanwhile.
- People's commands and quick calls, and what the bots do, are saved before anyone sees them. What bots say is not saved.

**When a match server stops**
- Two or more match servers share one log. Each gives a sign of life in NATS twice a second. After 2 s without one, another server takes its rooms. A server that is stopped properly hands over at once.
- Only silence that was watched counts. After a cut from NATS or a pause of its own, a server starts watching again, or both would take each other for dead.
- The name of the owner and its rising number are in the room's snapshot, not in a second table that could disagree with the log. Taking a room means writing a snapshot right after the last record. Only one server can succeed, and the old one cannot write any more.
- A server that has not reached NATS for 1.5 s has to prove with a write that a room is still its own before it plays on, answers or lets anybody in.
- If NATS is away for more than 5 s, rooms pause and go on when it is back. Nobody is told goodbye, because a browser would then give up its seat.
- The gateway has a list of match servers and asks all of them who has a room. It never reaches NATS, because it faces the internet and the log holds secrets. New rooms go to the first server that answers.
- A match server that is silent for 2.5 s is let go by the gateway. A paused one keeps its connections open for minutes.
- After a takeover the clock waits for the players who were there, for 5 s at most.
- Each room has one log in NATS JetStream, and all its matches are in it. Two logs could disagree after a crash. The log holds snapshots and the ticks after them.
- A room is saved after every change in the lobby, at the start and the end of a match, and every 10 seconds. A tick is saved if something happened, and at least once a second. So the clock may go back by one second at most.
- Every write names the last record that it knows. A server that was overtaken is refused and lets go of the room.
- The log holds the id of each request. A player who got no answer asks again, and it still counts once.
- A player whose room has no owner at the moment is not refused. The connection ends without an answer, and the browser tries again. Only a room that is not in the log, or cannot be read, is refused.
- A room comes back only if its ticks play back to the same events and the cards are the same. If not, that room is lost and the others are not.
- Bots start afresh after a restart, and what they were about to say is lost. A person's call is not.
- Without `NATS_URL` the log is in memory and matches are lost. The server says so when it starts. If NATS is set but cannot be reached, it does not start.
- NATS confirms a record before it is surely on the disk, which it makes sure of every 2 minutes. So the log survives NATS being killed, but up to 2 minutes may be lost if the computer loses power.
- `github.com/nats-io/nats.go` replaces writing the NATS protocol by hand. `play.sh` builds the NATS server itself, so that nobody needs Docker to play.

**The Storm**
- The host can choose that the game kills the server that runs the match, 80 to 40 seconds before the end. It is off at first, and it works in a simulated city too. The city stays "Simulated city", because only the server's failure is real.
- The server kills itself with SIGKILL. A proper stop would hand the match over by itself and show nothing.
- It strikes only if another server gave a sign within the last second. If none is ready, it waits until 20 seconds before the end and then leaves the match alone.
- The match is marked in the log before the server dies. Otherwise the next server would strike again.
- Before it dies, a server claims a turn in NATS for 10 seconds. Otherwise two servers could each count on the other and both be gone.
- The time shown runs from the strike until the match clock goes on, so waiting for the players is a part of it. Two servers measure it together, so on two computers their clocks have to agree.
- `STORM=on` allows it on a server, and `play.sh` sets it. Without it, no host is offered the choice.

**Seats**
- A bot plays from the moment a player drops. The player can return for 60 s. After that the bot keeps the seat to the end.
- Nobody can join a running match, or a player could leave and come back on the other team.
- The room code only opens the lobby. A secret token takes a seat back, and the newest connection wins.

**Limits**
- From one browser: 4 KB a message, and 5 messages a second with bursts of 10. Faster ones are read later, not refused. It is let go after 15 s of silence.
- From one address: 5 open rooms, 20 wrong codes a minute and 100 connections. Joining is not limited, because a campus can share one address.
- On one server: 200 rooms and 2,000 connections. A lobby closes after 10 minutes without activity, and a finished room after 5.

## Website

- The gateway serves the website, so one address is enough and only our own scripts run.
- Every action is the same two steps: pick a card, tool or call, then a district. Dragging does both at once.
- On a phone only the city scrolls. The tools stay in place, so nothing moves under a finger when a clue appears.
- The clock and the people are drawn ten times a second, the rest only when it changes. That keeps taps quick on a slow phone.
- Keepers see what a tool does, but not which fault it fixes. Finding that out is the game.
- The city to explore is a part of its own, without a server or a match. `three` draws it and replaces PixiJS, because one can turn the city, come closer and go inside. `@types/three` is for development only.
- Only players who open it load the 3D part. It is bigger than the rest of the website.
- Its streets and its railway treat all districts alike, and a district that fails there takes no other one down. Otherwise it would show who needs whom.
- City Rescue is a small game for one player in that city. It has its own rules in the browser, because it has no other player to be fair to. It never touches a match, and its stars stay on the device.
- City Rescue tells which tool helped, after the player found it. That teaches the clues for the real match. Faults on a road and Fog are left out, because a road tells who needs whom.
- Be the Breaker is the other game for one player, against a computer Keeper. Prices and durations come from `rules/cards.yaml`. How many people leave is its own, because a raid lasts 90 seconds and not ten minutes.
- Its test plays many raids with a careless and a thoughtful player. The first level forgives, and from the fifth on only a plan wins.
- Slow road and Cut the cable are left out, for the same reason as in City Rescue.
- The Daily Disaster is one City Rescue whose seed is the date on the player's own clock. So everybody gets the same city, and no server is needed.
- Its first try is written down when it starts, not when it ends. Otherwise a reload would give a second first try.
- Its result stays on the device, and a player could forge it. That is fine among friends, but not for a ranking. The shared text names no fault and no tool.
- Each repair is one drag. A button does the same, for whoever cannot drag.
- Traffic stops after 30 seconds without a touch, in a hidden tab and with reduced motion. During a rescue it goes on. A phone with slow graphics gets fewer dots.
- The guide tells what each card and tool does, but not which belong together or which district needs which. Its numbers are read from `rules/cards.yaml` when the website is built. Besides them only the faults of City Rescue go into the page, never which district needs which.
- The seat's token is kept in the tab, so a reload returns to the match.
- `jsdom` and `@testing-library/react`, with the `@testing-library/dom` it needs, replace a fake browser of our own. They are for tests only.

**Look and sound**
- A match is played in the 3D city, or in a simple view with one button. A device without its own graphics chip, or one that needs more than 150 ms for a picture, starts or continues in the simple view until the player asks for 3D.
- The 3D city of a match is told the states, the Breakers' own attacks, the Fixer's own results and the team's calls. It never gets a clue or which district needs which. A test plays all six roles and compares what it is told.
- Only the Fixer sees the helicopter, because the server tells nobody else that a tool was used.
- Slow road and Cut the cable show on the district's own street, which is the same for all. Which neighbour it is about stays in the Planner's words.
- In a room a card goes to that district. The arrow keys choose among all districts, so they lead outside.
- In 3D each building has a sign with its state and the number of clues. The clues stand beside the city, or open with a tap on a small screen, because signs with whole sentences would cover each other.
- Repairs by hand are only for City Rescue. In a match they would slow the Fixer down and change who wins.
- The simple view draws solid models from one fixed angle, on an ordinary canvas. It needs no library and is quick on a cheap phone.
- Each district stands on its own land. A road between two would tell who needs whom.
- Names, states and clues stay ordinary text, so a screen reader, a phone and a browser that cannot draw all work. The drawing never catches a tap.
- Lamp yellow is only for light in windows. Each state also has a word and a shape.
- Only the Detective and the Planner see from which side the darkness comes, because the direction tells which district needs which. For everybody else the windows go out here and there.
- A player hears only what their own view shows. Every sound is also written down.
- Sounds are plain waves made in the browser, not audio files. Muting is remembered.
- Nothing is drawn while nothing changes or the tab is hidden. `?fps` at the end of the address shows a frame counter and draws all the time.
- All scripts together stay under 300 KB compressed. CI fails above that.
- `@fontsource-variable/bricolage-grotesque` and `@fontsource/atkinson-hyperlegible` replace asking a font service, which would see every player's address.
- `@playwright/test` and `@axe-core/playwright` replace checking phone, desktop and accessibility by hand. They are for tests only.
- The player test comes after the artwork, not before it: we judge the fun with the city in place.

## Messages

- `proto/failcity/v1/game.proto` defines them. `google.golang.org/protobuf` and `@bufbuild/protobuf` replace encoding code written by hand. Generated files are committed, and CI checks that they are current.
- Updates are numbered for each player, because a shared number would show that somebody else did something.
- An update gets its number when it is sent. A slow browser skips old views without a gap, but every answer and call waits for it. With more than 64 waiting it is cut off and gets a full picture when it returns.
- The browser says every second what it has read. With 30 updates unread, new views wait, because the network would store them and deliver them old.
- A request keeps its id until it is answered. The server remembers the last 64 answers for each player.
- Times are sent as the tick they end at, so that they do not change ten times a second.

## Data

- Results of the player test go to `playtest/results.jsonl`, which is not in Git. They hold roles, times and answers, but no nicknames or addresses.
- A room can play again with the same seats. Its host takes everybody back to the lobby.

## Deployment
