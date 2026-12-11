# STRATEGY.md — Steady Flow

## The game in one paragraph

10 SOL of paper money, one 6-hour Pump.fun replay, ranked by net PnL after
every fee. The prize bar is beating **hold cash (0 SOL)** — an entry that
does not beat it keeps its ranking spot but earns nothing. The guardrails
are a **round trip of at least 0.01 SOL on each of at least 20 coins** and a
**maximum drawdown of 50% or less**; entries that miss them rank below every
entry that meets them. The final is scored on 6 hours of chain data that
start when the final phase opens — future data nobody can overfit to. So
the strategy must be robust across regimes, not tuned to one window.

## What the tape actually looks like

On the dev board the median entry loses money. That is the honest base
rate of this game: most new Pump.fun coins are rugs or slow bleeds, fees
are ~2.5–3% per round trip (95bps protocol + 30bps creator + 5,000 +
100,000 lamports per tx), and the bot only sees the tape one minute at a
time, so a rug can dump 20–40% inside a single batch and a stop can only
fire at the next batch. Any strategy that chases pumps, trades often, or
sizes big will bleed out on fees and gaps. Steady Flow is built around
that: **trade rarely, only on evidence, size small, exit mechanically.**

## Entry — buy steady climbers, never parabolic pumps

A coin qualifies for a main entry only if **all** of these hold:

| Rule | Value | Why |
|---|---|---|
| Age | 1–300 slots | As early as the harness allows. The dev data is blunt: a coin's peak comes a median 7 slots after create, and forward returns decay with every slot of delay — entries a minute later buy the top. (First version: 5–300 with a 30-slot momentum lookback; it lost −0.026 SOL on the real dev window.) |
| Price vs create | +5% to +80% | The +5% floor keeps out dead coins. The +80% ceiling keeps out parabolic pumps: a coin already +100% in its first two minutes is a blow-off top far more often than a runner. (First version: +10%..+250% — it selected for rugs.) |
| Trailing momentum | +1% to +15% over 5 slots | Rising, but not vertical. A +30% 5-slot spike is a pump top, not a trend. The lookback is short on purpose: a 30-slot lookback delays entry until the move is over. |
| Distinct buyers | ≥ 4 non-creator | One wallet pumping a coin is not demand. |
| Early buy flow | ≥ 1.0 SOL | Real money has arrived, not just noise. |
| Sell share | sells ≤ 35% of buys | Sellers are not already overwhelming buyers. |
| Top buyer share | ≤ 40% of buys | No single wallet dominates the early flow (whale trap). |
| Creator | bought 0.05–1.0 SOL, hasn't sold | Skin in the game, and not a creator who already dumped. |
| Real reserves | ≥ 1.5 SOL | The curve has real depth; also makes the 1% order cap usable. |

Candidates are taken oldest-first (deterministic order). Max **5 open
positions**. **One entry per coin, ever** — a coin that stopped out is
never re-entered (the dev window's worst loser lost twice on a re-entry;
blocking re-entries alone flipped the grade positive). Stake: **0.20 SOL
target**, hard-capped at **1% of the curve's real SOL reserves** and at
0.30 SOL, never below the 0.01 SOL minimum (if the cap is below the
minimum, no trade — sending it would only earn a rejection). No new
entries in the last 20 minutes of the window, and no new entries while
equity is 25% below its peak (the hard guardrail is 50%; halting at 25%
leaves room).

## Exits — mechanical, no discretion

| Rule | Trigger |
|---|---|
| Take half | +20% from entry: sell half the position, let the rest run. Taking it at +30% gave the gains back on this tape — winners retrace fast. |
| Trailing stop | Armed at +10%; exits when the price falls 20% below the peak. |
| Hard stop | −6% from entry. The level barely matters (lumpy prices gap through it) — what matters is that exits fire fast, so the time cap and flow exit do most of the work. |
| Flow reversal | Since entry, tape sells exceed 80% of tape buys (or sells with no buys at all). Sell flow leads price on a dump, so this fires earlier in a rug's collapse than the price stop, which at minute granularity only triggers after most of the damage is done. |
| Time cap | 150 slots (~1 min): exit whatever the price. A coin that hasn't moved in a minute is not a runner; holding it only pays fees. Longer holds (300–1500 slots) all graded worse. |
| Graduation | A `complete` event sells everything immediately. |

Probes exit whole and fast: +3%, −3%, or 60 slots, whichever comes first.

## Guardrail probes — the 20-mints bar, bought cheap

The main strategy alone banks 5–72 round trips depending on the regime —
too few on quiet windows. A separate probe program runs from 30% through
the window: **exactly 0.01 SOL** buys on flat, quiet coins (gain −20% to
+15% of create, trailing momentum 0% to +5%, sells ≤ 50% of buys, ≥ 3
buyers, ≥ 1.5 SOL real reserves, creator hasn't sold), up to 3 open, 3
per batch. A probe costs ~0.0005 SOL in fees when it exits flat, so 20
probes cost roughly 0.01 SOL — cheap insurance for a guardrail that
decides ranking. Late in the window (60%+ done and still short of 20
trips) a catch-up mode relaxes the probe filter (sells ≤ 65%, gain
±50%, no momentum test, up to 4 open) — a trip banked late is worth far
more than probe selectivity. Probes never touch the creator-sold or
reserve-floor tests: legality and "not already rugged" are non-negotiable.

## What the numbers say (real dev-window grade, not synthetic)

Graded with the kit's own CLI on the real dev window
(`node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot repo
--driver process`); 32 variants across 3 rounds, full table in
`tests/sweep/results.csv`, confirmed grade in
`tests/sweep/final-confirm.json`.

- **Tuned bot (this commit): +0.0214 SOL net PnL** (+21,420,901
  lamports), 54 fills, 26 distinct mints (guardrail: ≥ 20 ✓), max
  drawdown 0.25% (limit 50% ✓), Sharpe +0.12. Gross edge +0.0436 SOL,
  fees −0.0222 SOL. 5 of 26 coins won; best +0.0299 SOL, worst −0.0058.
- The winning region is **flat, not a spike**: minAge 1–2 slots,
  momentum lookback 3–10 slots, take-profit 15–20%, one entry per coin —
  all 8 neighbourhood variants beat cash at **+0.017 to +0.023 SOL**.
  The applied values sit at the centre of that region.
- Honest caveats: the 90% bootstrap interval is **−0.034 to +0.094
  SOL** (contains 0 — the edge is small vs the variance), and at 2×
  fees the same run nets −0.0066 SOL (fee-sensitive). The final window
  is different hidden data; this is a real but small edge, not a
  guarantee.
- What did **not** work (all on the same dev window): the original slow
  settings −0.026 SOL; the house pilot momentum −9.61 SOL, pilot
  reversion −3.90 SOL, pilot sniper −0.48 SOL, equal-weight −0.019 SOL
  (hold cash is exactly 0). Longer holds, riding winners, bigger stakes,
  and dip-buying all graded worse. The dev window punishes everything
  except fast, small, one-shot entries into the first pump.

The earlier synthetic harness numbers (`tests/results.json`, 9/12 windows
beating cash, +2.44 SOL) did **not** transfer to the real window and are
kept only as labelled synthetic history — the synthetic simulator speaks
the old assumed protocol and is stale since the rewire to the kit's real
protocol. Trust only grade-local.

Two bugs found by the harness during development, fixed before these
numbers: (1) create events carry the creator in a `creator` field the
parser didn't read, so the creator-buy filter silently rejected every
coin and zero main entries fired; (2) the 1% order cap applies to **real**
reserves, not total (virtual + real) reserves — sizing from total reserves
would have sent orders the real harness rejects. Both are documented in
PROTOCOL.md.

## What this strategy deliberately does not do

- No leverage, no shorts (both disabled by the harness anyway).
- No averaging down, no martingale, no re-entry into a coin that stopped
  out (a stop-out is information).
- No chasing: if a coin is already +80% it is gone; there will be another.
- No reliance on any single window: every threshold was checked across
  rug, bear, drought, whale, runner-heavy, and flat regimes, plus fresh
  seeds the thresholds were never tuned against.
