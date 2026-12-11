# PROTOCOL.md — wire format, fill model, and what is still unverified

## Transport

JSON lines over stdio. The bot reads one JSON object per line on stdin and
writes exactly one JSON object per line on stdout, in order. It never
crashes on a bad line: unparseable input, unknown message shapes, and
missing fields all produce an empty orders reply. No network, no
randomness, no wall-clock — the same input bytes always produce the same
output bytes (verified: two runs over the same tape are byte-identical,
`tests/run.mjs --only determinism`).

## Messages (ASSUMED — see "Unverified" below)

| Harness → bot | Bot replies |
|---|---|
| `{"type":"hello","capital_lamports":"10000000000","window_slots":54000,"start_slot":300000000}` | `{"type":"hello","ok":true}` |
| `{"type":"batch","slot":N,"events":[...]}` | `{"type":"orders","orders":[...]}` |
| `{"type":"end"}` | `{"type":"orders","orders":[]}` |

An order is `{"mint":M,"side":"buy","lamports":"..."}` or
`{"mint":M,"side":"sell","tokens":"..."}` — amounts are decimal strings,
never numbers (lamports and token base units exceed float precision).

## Events

| Kind | Fields the bot reads |
|---|---|
| `create` | `mint`, `slot`, `creator` (wallet), `price_lamports`, `sol_reserves_lamports`, `token_reserves` |
| `trade` | `mint`, `slot`, `wallet`, `side` (`buy`/`sell`), `sol_lamports`, `tokens`, `price_lamports`, `sol_reserves_lamports`, `token_reserves` |
| `complete` | `mint`, `slot` (graduation — the bot sells everything) |

Defensive aliases are accepted for every field (`mint`/`token`/`address`,
`wallet`/`trader`/`buyer`/`user`/`signer`/`creator`, `kind`/`type`/`event`
with `CreateEvent`/`TradeEvent`/`CompleteEvent` spellings, and so on).
Unknown event kinds are ignored, never fatal.

Price convention assumed: `price_lamports` is lamports per **whole**
token, denominator 1,000,000 token base units. `sol_reserves_lamports`
is the **real** SOL reserve (what the curve account holds), **not**
including the 30 SOL virtual constant — that is what the chain reports
for a Pump.fun curve, and it is what the harness caps orders against
(`max_order_bps_of_real_reserve`). If a tape instead reported total
(virtual + real) reserves, the bot's cap math would still be safe (it
would size smaller), but its reserve filters would be too loose; see the
verification checklist.

## Fill model

The harness sends market data only — no fill confirmations, no cash
balance, no position list. The bot therefore tracks its own fills from
the published rules:

- An order sent in a batch at slot S settles at **S + 2 slots**
  (`latency_slots: 2`), at the tape price then.
- Buys pay the fee schedule (95bps protocol + 30bps creator + 5,000 +
  100,000 lamports per tx) and buy tokens on the constant-product curve
  (virtual 30 SOL / 1,073,000,000,000,000 token base units).
- Sells are clamped to tokens actually held; proceeds are credited net of
  the same fee schedule.
- Orders are pre-checked against every published cap (minimum 0.01 SOL,
  1% of real reserves, 5 open positions, 16 orders per batch, cash on
  hand minus a 0.05 SOL buffer for estimate error), so a well-formed order
  should never reject. Positions exist only after settlement; a sell for
  a position that never settled is dropped, never double-counted.

The local simulator (`tests/sim.mjs`) implements the same rules on its
own curve state, so the bot's internal bookkeeping and the simulator's
ledger can be compared — they agree to the lamport on fills.

## Verification checklist — do these against the kit before submitting

The official kit could not be downloaded while building (see SUBMIT.md),
so the following are **assumptions**, not facts. Each one is a single
place in the code; check it against the kit's `protocol.schema.json` and
harness docs, fix, re-run `tests/run.mjs`, and only then bundle.

1. **Hello reply shape.** The bot answers hello with
   `{"type":"hello","ok":true}`. If the kit expects an empty orders reply
   to hello instead, change the hello branch in `handleLine` to reply
   `{"type":"orders","orders":[]}`.
2. **Batch field names.** Assumed `{"type":"batch","slot":N,"events":[...]}`.
   If the kit uses different top-level keys, adjust `handleLine` only.
3. **Event field names.** Assumed `kind`/`mint`/`slot`/`wallet`/`creator`/
   `side`/`sol_lamports`/`tokens`/`price_lamports`/`sol_reserves_lamports`/
   `token_reserves`. The parser already accepts the common aliases; add
   any the kit uses that are missing.
4. **Price denominator.** Assumed `price_lamports` is per whole token
   (denominator 1,000,000 base units). If the kit's price is per base unit
   or uses a different denominator, the entry/exit math in `main.ts`
   (gain, momentum, peak tracking) needs the denominator changed in one
   place (`priceDen` handling in `parseEvent`/`applyEvent`).
5. **Reserve semantics.** Assumed `sol_reserves_lamports` is real reserves
   (see above). If the kit's field is total reserves, subtract the 30 SOL
   virtual constant in `realReservesLamports`.
6. **Order shape.** Assumed `{"mint","side":"buy","lamports":"..."}` and
   `{"mint","side":"sell","tokens":"..."}` with string amounts. If the kit
   wants numbers, a `pct`, or a different side spelling, change the
   `Order` construction in `decideOrders` only.
7. **End message.** Assumed `{"type":"end"}` ends the run with an empty
   orders reply. If the kit sends a different terminator, add it to the
   `end`/`close`/`final` branch.
8. **Fill pricing.** Assumed fills price off the recorded curve state at
   the settle slot with constant-product impact. If the kit prices fills
   off the recorded trade price with no impact, the bot's internal
   estimates will be slightly optimistic — harmless (the harness's fills
   are authoritative; the bot only uses its estimates for exit triggers),
   but re-run the sim with the matching rule.

## Bugs found while building (fixed; recorded so they are not reintroduced)

- **Creator field.** Create events carry the creator in a `creator`
  field. The first parser only read `wallet`/`trader`/… for the wallet,
  so `CoinState.creator` stayed `null`, the creator-buy filter rejected
  every coin, and zero main entries ever fired. Fixed by adding `creator`
  (last) to the wallet alias list. Regression test: the suite must show
  `main > 0` trades on every window.
- **Real vs total reserves.** The first version sized orders at 1% of
  total (virtual + real) reserves (~30 SOL), i.e. up to 0.30 SOL on a
  newborn coin. The harness cap is 1% of **real** reserves, so those
  orders would reject. Fixed: `maxOrderFor` uses real reserves, and the
  generator/sim report real reserves in the tape. Regression test: the
  suite must show `rej=0` (or only `over_open_positions`, never
  `over_cap`).
- **Boundary events.** A tape event at exactly a batch's end slot belongs
  to the next batch (floor-division grouping). The simulator's cap check
  used `<= batch.slot` and counted it, rejecting orders the bot sized
  correctly from the batch it had actually seen. Fixed in the sim
  (`stateAt(tl, batch.slot - 1)` for the cap check only; fills still use
  the true settle-slot state).
- **Refund-and-requeue.** `settlePending` used to refund a buy for an
  unknown coin and keep the order pending, which would have spent the
  same cash twice if the coin reappeared. Now it refunds and drops the
  order.
