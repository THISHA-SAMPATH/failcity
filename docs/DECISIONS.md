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

## Website

## Messages

## Data

## Deployment
