# Balance

Written by `cmd/balance`. Do not edit it by hand. To repeat it exactly, run this in `server/`:

```
go run ./cmd/balance -matches 10000 -seed 1
```

- 10000 matches for each setting. Config `b9d7e5cfd775094f`.
- Both teams are bots of the same level. Their speeds in `rules/bots.yaml` are guesses, so this shows how the rules behave, not how people will do.
- Every number is also in `balance.csv`.

## Who wins

Target: Keepers win 45 to 55% with normal bots.

| Bots | Energy | Keepers win | 95% interval | On target | Mean length | Mean repair | Wrong tools | Decided by 2:00 |
|---|---|---|---|---|---|---|---|---|
| easy | normal | 4.8% | 4.4 to 5.3% | no | 430 s | 38.2 s | 16.9% | 55.0% |
| normal | normal | 92.8% | 92.3 to 93.3% | no | 596 s | 19.7 s | 10.4% | 52.3% |
| hard | normal | 100.0% | 100.0 to 100.0% | no | 600 s | 9.7 s | 5.1% | 100.0% |
| easy | beginner | 23.6% | 22.8 to 24.4% | no | 496 s | 37.0 s | 17.0% | 5.0% |
| normal | beginner | 99.0% | 98.8 to 99.2% | no | 599 s | 19.4 s | 10.6% | 98.0% |
| hard | beginner | 100.0% | 100.0 to 100.0% | no | 600 s | 9.6 s | 5.5% | 100.0% |

"Decided by 2:00" means that the people left at that moment already pointed to one winner at least 95% of the time.

## Cards, easy bots

"When busy" is how often that team wins the matches in which the card is played more often per minute than usual. Target with normal bots: at most 60% for a Breaker card.

| Card | Plays per match | In Breaker wins | Breakers win when busy | On target |
|---|---|---|---|---|
| pull-the-plug | 2.9 | 96% | 94.9% | no |
| rush-hour | 1.7 | 82% | 93.4% | no |
| slow-road | 0.8 | 55% | 96.7% | no |
| cut-the-cable | 0.5 | 37% | 91.9% | no |
| bad-update | 2.6 | 97% | 97.0% | no |
| slow-leak | 1.9 | 88% | 94.1% | no |
| empty-shelves | 2.1 | 90% | 93.2% | no |
| expired-badge | 2.6 | 98% | 97.8% | no |
| echo | 2.4 | 94% | 96.4% | no |
| fog | 1.8 | 74% | 94.2% | no |

| Tool | Uses per match | Keepers win when busy |
|---|---|---|
| look-closer | 7.8 | 4.7% |
| restart | 3.0 | 3.2% |
| add-servers | 0.6 | 4.7% |
| roll-back | 4.4 | 3.8% |
| circuit-breaker | 3.2 | 5.0% |
| queue-limit | 3.6 | 7.4% |
| reroute | 1.4 | 5.0% |
| renew-badge | 2.7 | 3.8% |

## Cards, normal bots

"When busy" is how often that team wins the matches in which the card is played more often per minute than usual. Target with normal bots: at most 60% for a Breaker card.

| Card | Plays per match | In Breaker wins | Breakers win when busy | On target |
|---|---|---|---|---|
| pull-the-plug | 4.9 | 99% | 11.5% | yes |
| rush-hour | 1.3 | 62% | 10.8% | yes |
| slow-road | 1.1 | 62% | 13.1% | yes |
| cut-the-cable | 0.3 | 15% | 3.7% | yes |
| bad-update | 4.3 | 100% | 10.8% | yes |
| slow-leak | 1.8 | 83% | 11.7% | yes |
| empty-shelves | 3.1 | 94% | 8.5% | yes |
| expired-badge | 4.3 | 100% | 11.7% | yes |
| echo | 3.6 | 99% | 6.7% | yes |
| fog | 2.3 | 69% | 7.4% | yes |

| Tool | Uses per match | Keepers win when busy |
|---|---|---|
| look-closer | 7.2 | 90.1% |
| restart | 5.1 | 88.8% |
| add-servers | 0.4 | 91.1% |
| roll-back | 6.4 | 90.8% |
| circuit-breaker | 5.0 | 90.0% |
| queue-limit | 4.6 | 93.1% |
| reroute | 1.3 | 85.1% |
| renew-badge | 4.6 | 86.7% |

## Cards, hard bots

"When busy" is how often that team wins the matches in which the card is played more often per minute than usual. Target with normal bots: at most 60% for a Breaker card.

| Card | Plays per match | In Breaker wins | Breakers win when busy | On target |
|---|---|---|---|---|
| pull-the-plug | 5.7 | 0% | 0.0% | yes |
| rush-hour | 0.2 | 0% | 0.0% | yes |
| slow-road | 1.4 | 0% | 0.0% | yes |
| cut-the-cable | 0.0 | 0% | 0.0% | yes |
| bad-update | 5.0 | 0% | 0.0% | yes |
| slow-leak | 1.0 | 0% | 0.0% | yes |
| empty-shelves | 3.8 | 0% | 0.0% | yes |
| expired-badge | 5.0 | 0% | 0.0% | yes |
| echo | 4.1 | 0% | 0.0% | yes |
| fog | 1.2 | 0% | 0.0% | yes |

| Tool | Uses per match | Keepers win when busy |
|---|---|---|
| look-closer | 2.2 | 100.0% |
| restart | 5.8 | 100.0% |
| add-servers | 0.2 | 100.0% |
| roll-back | 6.2 | 100.0% |
| circuit-breaker | 5.6 | 100.0% |
| queue-limit | 4.2 | 100.0% |
| reroute | 0.3 | 100.0% |
| renew-badge | 5.1 | 100.0% |
