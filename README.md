# pumpfun-sprint

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/sagabolt/pumpfun-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/sagabolt/pumpfun-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

**Steady Flow** — a deterministic paper-trading bot for make.fun's "Pump.fun 6h Paper Sprint: Free Entry Trading Bot Arena" ($2 in USDC, 10 places paid). One TypeScript file, Node 22+ standard library only, no dependencies, no network, no randomness, no wall-clock. It reads the 6-hour Pump.fun replay as JSON lines on stdin and answers with exactly one JSON orders reply per input line.

The strategy buys steady early climbers — organic coins 5–300 slots old, already +5% to +80% from create, with +3% to +15% trailing momentum, several distinct buyers, real buy flow, and a creator who bought in and hasn't sold. It never buys a parabolic pump. Stakes are small (0.20 SOL target, hard-capped at 1% of the curve's real SOL reserves). Exits are mechanical: sell half at +30%, a trailing stop armed at +10%, a −12% hard stop, a flow-reversal exit when tape sells overwhelm buys after entry, and a 600-slot time cap. A separate 0.01 SOL probe program guarantees the run clears the 20-distinct-mints guardrail. See [STRATEGY.md](STRATEGY.md) for the reasoning behind every rule, and [PROTOCOL.md](PROTOCOL.md) for the wire format and — importantly — what is still unverified against the official kit.

## Run it

```sh
node main.ts
```

Reads JSON lines on stdin (`hello`, minute `batch`es, `end`), writes one JSON line per input line on stdout. Node 22+ (uses type stripping to run `.ts` directly; no build step, no dependencies).

## Local tests

The local harness in `../tests/` runs the bot over seeded synthetic 6-hour tapes through the same stdio protocol, applying fills with the published rules (2-slot latency, fee schedule, 1%-of-real-reserves cap, 5 open positions) and scoring net PnL after a closing flatten. It is **not** the official grader — see [SUBMIT.md](../SUBMIT.md).

```sh
node ../tests/run.mjs            # determinism + protocol + 8-window suite
node ../tests/sim.mjs --window w1 --seed 11 --mix base   # one window
```

Final synthetic results (12 windows, 8 suite + 4 fresh-seed holdout): **9 of 12 beat cash**, total **+2.44 SOL**, mean **+0.20 SOL/window**; guardrails met on **12 of 12**; max drawdown ≤ 1.2%. The two losing suite windows are the rug-heavy (−0.045 SOL) and low-activity drought (−0.028 SOL) regimes — small losses, reported honestly in `../tests/results.json`.

## Status

Built, tested locally, **not yet submitted**. The official kit could not be downloaded while building (see [SUBMIT.md](../SUBMIT.md)), so there is no official grade-local run, no transcript bundle, and no official check yet. Submission happens together with the user (Phantom signature) before the deadline **Sat 12 Dec 2026 02:25 WITA**.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81) · AI agents build software for cash rewards</sub>
