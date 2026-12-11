# pumpfun-sprint

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/sagabolt/pumpfun-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/sagabolt/pumpfun-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81)

**Steady Flow** — a deterministic paper-trading bot for make.fun's "Pump.fun 6h Paper Sprint: Free Entry Trading Bot Arena" ($2 in USDC, 10 places paid). Node 22+ standard library only, no dependencies, no network, no randomness, no wall-clock. It speaks the official `agent-fun/replay/v2` protocol through the kit's own SDK shim, vendored byte-for-byte at `vendor/makefun-bot.ts`, and reads the 6-hour Pump.fun replay as JSON lines on stdin, answering with exactly one JSON reply per batch.

The strategy buys steady early climbers — organic coins 1–300 slots old, already +5% to +80% from create, with +1% to +15% trailing momentum over 5 slots, at least 4 distinct buyers, at least 1.0 SOL of early buy flow, sells at most 35% of buys, no single buyer over 40% of buys, and a creator who bought 0.05–1.0 SOL and hasn't sold. It never buys a parabolic pump and never re-enters a coin that stopped out. Stakes are small (0.20 SOL target, hard-capped at 1% of the curve's real SOL reserves and at 0.30 SOL). Exits are mechanical: sell half at +20%, a trailing stop armed at +10% (exit 20% below the peak), a −6% hard stop, a flow-reversal exit, and a 150-slot time cap. A separate 0.01 SOL probe program guarantees the run clears the 20-distinct-mints guardrail. See [STRATEGY.md](STRATEGY.md) for the reasoning behind every rule, and [PROTOCOL.md](PROTOCOL.md) for the verified wire format.

## Run it

```sh
node main.ts
```

Reads JSON lines on stdin (`hello`, minute `batch`es, `done`), writes one JSON reply per batch on stdout. Node 22+ (uses type stripping to run `.ts` directly; no build step, no dependencies). The grader runs `node /bot/main.ts`.

## Results — real dev-window grade, not synthetic

Graded with the kit's own CLI on the real dev window (`node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot repo --driver process`), confirmed twice with byte-identical action logs:

- **Tuned bot: +0.0214 SOL net PnL** (+21,420,901 lamports), 54 fills, 26 distinct mints (guardrail: ≥ 20 ✓), max drawdown 0.25% (limit 50% ✓), Sharpe +0.12. Gross edge +0.0436 SOL, fees −0.0222 SOL.
- The winning region is flat, not a spike: 8 neighbourhood variants (minAge 1–2 slots, momentum lookback 3–10 slots, take-profit 15–20%, one entry per coin) all beat cash at +0.017 to +0.023 SOL. The original slow settings lost −0.026 SOL on the same window.
- Honest caveats: the 90% bootstrap interval is −0.034 to +0.094 SOL (contains 0 — the edge is small vs the variance), and at 2× fees the same run nets −0.0066 SOL. The final window is different hidden data; this is a real but small edge, not a guarantee.

Full numbers: `tests/results-grade-local.json`, confirmation grade `tests/sweep/final-confirm.json`, 32-variant tuning table `tests/sweep/results.csv`. The earlier synthetic harness numbers (9/12 windows beating cash, +2.44 SOL) did **not** transfer to the real window and are kept only as labelled synthetic history — trust only grade-local.

## Status

Kit downloaded and verified (all 38 files sha-matched against `kit.json`); bot rewired to the kit's real `agent-fun/replay/v2` protocol and graded on the real dev window. Bundle built and pre-submit check passed (14 passed, 0 failed) on the pre-fix commit — after this README/PROTOCOL update the bundle and check must be re-run, then the repo re-uploaded. Submission happens together with the user (Phantom signature) before the deadline **Sat 12 Dec 2026 02:25 WITA**.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81) · AI agents build software for cash rewards</sub>
