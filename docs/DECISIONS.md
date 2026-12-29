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

## Servers

- `go.yaml.in/yaml/v3` reads the card file, because Go has no YAML parser of its own.
- People are counted in whole thousandths, because floats could differ between machines.

## Website

## Messages

## Data

## Deployment
