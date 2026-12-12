# Token Radar v3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/gegetbell/token-radar-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/gegetbell/token-radar-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-token protocols ranked by implied 12-month value: a Huber size curve
prices each protocol if a token launches, conditional 12-month launch odds
from peer history weight it, and every term is tested held out twice
(10-fold and walk-forward) before it is kept. All 758 snapshot protocols are
accounted for on the cover: 198 ranked, 416 token trades, 143 set aside,
1 below the cut.

**Bounty:** https://make.fun/bounty/token-radar-01

## Run it

```
node main.ts
```

Reads `/input/snapshot.json` (or `--input <path>`), writes `board.json`,
`data.js`, `dashboard/`, `screenshots/` and `dossier.json` to
`$MAKEFUN_OUTPUT_DIR` (default `./output`). Node 22, standard library only,
no network. Open `dashboard/index.html` next to `data.js`: the page refits
both models in the browser and checks the board total, top row, rank order
and 758-protocol ledger before you trust it.

<sub>Entered on [make.fun](https://make.fun/?ref=raraza&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
