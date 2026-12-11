# PROTOCOL.md — wire format, fill model, verified against the official kit

## Protocol

`agent-fun/replay/v2`, spoken through the kit's own SDK shim, vendored
byte-for-byte at `vendor/makefun-bot.ts` (the kit's `sdk/ts/makefun-bot.ts`).
The shim owns the wire: the strategy in `strategy.ts` only decides orders
via `onBatch`. The official kit was downloaded and verified (all 38 files
sha-matched against `kit.json`, `kit.json` sha matched the API), and the
protocol below was checked against the kit's `protocol.schema.json` and
`competition.yaml`, then confirmed end-to-end with a smoke test plus
`grade-local` on the real dev window. Nothing in this file is assumed
anymore — the earlier assumed wire format (hello/batch/end with
`{"type":"orders"}` replies and `lamports`/`tokens` orders) was wrong and
is documented in the history section at the bottom so it is not
reintroduced.

## Transport

JSON lines over stdio. The harness reads one JSON object per line on stdin
and the bot writes exactly one JSON object per line on stdout, in order.
stdout carries replies only — diagnostics go to stderr. Harness → bot
lines are at most 1 MiB; bot → harness lines at most 64 KiB. No network,
no randomness, no wall-clock — the same input bytes always produce the
same output bytes (the grader runs every entry twice and the two action
logs must match byte for byte; the only randomness source a bot may use
is `hello.seed`).

## Messages

| Harness → bot | Bot replies |
|---|---|
| `{"type":"hello","protocol":"agent-fun/replay/v2","seed":S,"universe":{...},"capital":{"lamports":"10000000000"},"caps":{...},"latency_slots":2,"fees":{...}}` | (none — the shim answers internally; the strategy's `onHello` hook runs once, before the first batch) |
| `{"type":"batch","seq":N,"slot":S,"events":[...],"marks":[...],"fills":[...],"account":{...}}` | `{"type":"reply","seq":N,"orders":[...]}` — exactly one reply per batch, echoing the batch's `seq` |
| `{"type":"done","seq":N,"reason":"end_of_data"\|"aborted","account":{...}}` | (none — the shim closes; the strategy's `onDone` hook runs once, last) |

An order is a buy `{"side":"buy","client_id":C,"mint":M,"quote_lamports":"...","max_slippage_bps":N}` (SOL to spend, curve fees included) or a sell `{"side":"sell","client_id":C,"mint":M,"token_amount":"...","max_slippage_bps":N}`. Amounts are decimal strings (u64), never numbers. `client_id` is 1–64 chars of `[A-Za-z0-9_-]`, never starting with `_` (reserved for the harness's own closes), unique in the run; the shim assigns `o1, o2, …` when omitted. A reply with more orders than `caps.max_orders_per_batch`, or any malformed order, throws `OrderError` in the shim — the bot fails locally instead of in grading.

## Events

| Kind | Fields the bot reads |
|---|---|
| `CreateEvent` | `mint`, `bonding_curve`, `user`, `creator`, `name`, `symbol`, `uri`, `virtual_sol_reserves`, `virtual_token_reserves`, `real_token_reserves`, `token_total_supply`, `is_mayhem_mode`, `is_cashback_enabled`, `quote_mint`, `creator_fee_bps` (real SOL reserves start at 0) |
| `TradeEvent` | `mint`, `user`, `is_buy`, `sol_amount`, `token_amount`, `virtual_sol_reserves`, `virtual_token_reserves`, `real_sol_reserves`, `real_token_reserves`, `creator`, `fee` / `creator_fee` and their basis points, `timestamp` (reserves are **post-trade**; on SOL curves the `*_quote_*` fields are the ones to use) |
| `CompleteEvent` | `mint`, `bonding_curve`, `user`, `timestamp`, `quote_mint` (graduation — positions are closed by the harness) |

Every event also carries chain metadata: `slot`, `signature`, `block_time`, `chain_seq`. The universe excludes mayhem-mode coins and cashback-enabled coins — they are never delivered. `marks` in each batch carry the latest post-trade reserves of mints the bot holds or has an order pending in; `fills` report the orders that resolved since the previous batch, and `account` is the cash + positions after those fills.

## Caps and fees (from `competition.yaml`)

- Capital: 10 SOL (`10000000000` lamports). Max 5 open positions. Buys on one mint in one reply may together spend at most 100 bps (1%) of that mint's **real** SOL reserve at decision time. Max 16 orders per batch. No shorts, no leverage.
- Latency: orders decided on the batch for slot S fill at slot S + 2, at the tape price then.
- Fees: protocol 95 bps + creator 30 bps (fallbacks; the per-trade fee fields on the event are authoritative), base fee 5,000 lamports + priority fee 100,000 lamports per tx. Seeded transaction failures: 200 bps (2% of orders fail — tx fees paid, nothing traded).
- Rejections (reported in a later batch's `fills`, never fatal): `max_slippage`, `max_open_positions`, `max_order_size`, `max_orders_per_batch`, `insufficient_cash`, `insufficient_tokens`, `not_in_universe`, `token_complete`, `zero_amount`, `duplicate_client_id`, `after_end`.
- Harness closes arrive as sell fills with client ids `_complete_<n>` (curve completed), `_flatten_<n>` (replay ended) or `_writeoff_<n>` (the close would not cover its tx fees: tokens written off, `quote_lamports` `"0"`).

## Fill model

The harness sends market data plus fills — no fill confirmations are
guessed. The bot therefore does **not** track its own fills from assumed
rules: the shim keeps `state` current (account, positions, every curve's
latest reserves, orders still in flight) from the harness's own `fills`
and `account` in each batch, and the strategy reads that state. Buys on
one coin in one reply share one size cap, and the bot's own fills on one
coin in one slot move the reserves for each other, so splitting an order
never gets a better price than sending it whole.

## History — what the first build got wrong (fixed; recorded so it is not reintroduced)

- **Assumed wire format.** The first build invented its own protocol (`hello`/`batch`/`end`, `{"type":"orders"}` replies, `lamports`/`tokens` orders, `price_lamports`/`sol_lamports` event fields). The kit's `protocol.schema.json` showed the real format is `agent-fun/replay/v2` with `{"type":"reply","seq":N,"orders":[...]}` replies and `quote_lamports`/`token_amount`/`max_slippage_bps` orders, and real event fields `sol_amount`/`is_buy`/`real_sol_reserves`/…. The bot was rewired onto the kit's own vendor shim (commit `08aceb7`) and the protocol verified with a smoke test plus grade-local. The synthetic harness (`tests/sim.mjs`, `tests/run.mjs`) still speaks the old assumed protocol and is stale — kept only as labelled synthetic history.
- **Creator field.** Create events carry the creator in a `creator` field. The first parser only read `wallet`/`trader`/… for the wallet, so `CoinState.creator` stayed `null`, the creator-buy filter rejected every coin, and zero main entries ever fired. Fixed by adding `creator` (last) to the wallet alias list. Regression test: the suite must show `main > 0` trades on every window.
- **Real vs total reserves.** The first version sized orders at 1% of total (virtual + real) reserves (~30 SOL), i.e. up to 0.30 SOL on a newborn coin. The harness cap is 1% of **real** reserves, so those orders would reject. Fixed: `maxOrderFor` uses real reserves. Regression test: the suite must show `rej=0` (or only `over_open_positions`, never `over_cap`).
