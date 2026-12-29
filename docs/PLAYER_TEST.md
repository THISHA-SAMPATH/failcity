# Player test

Six people play while you watch without helping. The aim is to learn whether
the game is fun, before we build any more of it.

## Before

1. Run `bash play.sh` and wait for `Open http://localhost:8080`.
2. Open the game on your own phone and play one match against bots.
3. Pick six people who have not seen the game. At least two should not code.

## Phones

On Windows with WSL, the game can be reached only from the same computer. These
two commands open one port to devices on the same network. Run them in
PowerShell as administrator:

    netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=8090 connectaddress=127.0.0.1 connectport=8080
    New-NetFirewallRule -DisplayName "FailCity test" -Direction Inbound -Protocol TCP -LocalPort 8090 -Profile Private -RemoteAddress LocalSubnet -Action Allow

The port opens only on networks that Windows calls private. Use your home Wi-Fi
or your own hotspot, and set it to "Private network" in Settings, Network. Do not
do that on a shared or public network.

Find the computer's address with `ipconfig` and open `http://ADDRESS:8090` on the
phone.

All phones then seem to come from one address, so together they may open 5 rooms.

Close the port again after the test:

    netsh interface portproxy delete v4tov4 listenaddress=0.0.0.0 listenport=8090
    Remove-NetFirewallRule -DisplayName "FailCity test"

If you changed a network to private only for this, change it back.

## During

1. Say only this: "One team breaks the city. The other keeps the lights on. Your
   screen shows what only you know. Talk to your team."
2. Give everybody two minutes to read "How to play" on the first page.
3. Seat three people on each side. Teams should not see each other's screens.
4. Play two matches with normal energy. In the second, the teams change sides.
5. Do not explain or help. Write down the first time each person asks or gets
   stuck, and what they were looking at.
6. Watch who opens the "?" during a match, and for what.
7. Watch whether one Breaker spends all the shared energy while the others wait.
8. After each match, everybody answers the two questions on their screen.

## After

Each match and answer is one line in `playtest/results.jsonl`. It holds no names
and stays on this computer.

| Look at | Good | If not |
|---|---|---|
| `play_again` after the last match | 4 of 6 say yes | Change the rules, not the graphics |
| `average_repair_seconds` | 40 or less | Make the clues clearer |
| `winner` over several matches | Both teams win some | Tune `rules/cards.yaml` with these times |
| `wrong_tools` of `tools_used` | Falls in the second match | The clues do not teach enough |

Two matches are too few to judge balance. In bot trials, Keepers won about half
when a repair took 24 seconds on average.

Also ask: did anyone name the fix from the symptom alone, without the numbers or
logs? If so, the Watcher and the Detective need clues that depend on each other.
