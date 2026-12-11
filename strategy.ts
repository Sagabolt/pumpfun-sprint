// Steady Flow — deterministic paper-trading bot for make.fun's pumpfun-replay
// template (pumpfun-forward-6h, ranked by net_pnl), built on the kit's own
// vendor shim (agent-fun/replay/v2). The shim owns the wire: it reads
// hello/batch/done, keeps state current (account, positions, curves, fills)
// and writes exactly one {"type":"reply","seq":N,"orders":[...]} per batch.
// This file is only the strategy: what to buy, what to sell, and when.
//
// Entry: selective early-momentum on organic coins (age 1-300 slots,
// +5%..+80% from create, trailing momentum +1%..+15% over the last 5 slots
// — catch the first pump, never parabolic pumps), small stakes capped at
// 1% of real reserves. Exits are mechanical (half at +20%, trailing stop,
// -6% hard stop, flow-reversal exit, 150-slot time cap; one entry per coin,
// never re-enter a loser), plus 0.01 SOL guardrail probes so the run
// always clears the 20-distinct-mints bar (each trip >= 0.01 SOL).
// Tuned on the kit's real dev window with grade-local (see SUBMIT.md):
// the first pump is where the money is — entries a minute later buy the
// top — and losers must be cut fast and never re-entered.
//
// Deterministic by construction: no clock, no randomness, no network;
// iteration only over insertion-ordered maps fed by the batch stream, and
// candidates are sorted before any decision. Prices are reserve ratios
// (virtual_quote / virtual_token); money is BigInt lamports. Floats are
// used only for ratios and SOL-denominated signal thresholds, never for
// order amounts.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** SOL to put into one main position in total. */
  stakeSol: number;
  /** Smallest buy worth sending (also the guardrail round-trip floor). */
  minBuySol: number;
  /** Most SOL per main buy order (the 1% reserve cap applies too). */
  maxBuySol: number;
  /** Slots since the CreateEvent before an entry is allowed. */
  minAge: number;
  /** Slots after the CreateEvent after which a coin is too old to enter. */
  maxAge: number;
  /** Distinct buying wallets seen on the coin. */
  minDistinctBuyers: number;
  /** SOL of early buy flow (buys minus nothing — gross buys). */
  minEarlyBuySol: number;
  /** Sells at most this share of early buys. */
  maxSellShare: number;
  /** Largest single wallet's share of early buy SOL. */
  maxTopBuyerShare: number;
  /** Creator's own buys must total within this SOL band. */
  creatorBuyMinSol: number;
  creatorBuyMaxSol: number;
  /** Price already up this much from create (fraction). */
  minGain: number;
  /** ...but not more than this (not parabolic). */
  maxGain: number;
  /** Curve real SOL reserves at entry. */
  minRealReserveSol: number;
  /** Trailing momentum over this many slots (fraction). */
  momentumWindow: number;
  /** ...but not more than this (not a vertical spike). */
  maxMomentum: number;
  /** Exits. */
  takeProfit: number;
  trailingArm: number;
  trailingDrop: number;
  hardStop: number;
  timeCapSlots: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Most entries per curve over the run. */
  maxEntriesPerCoin: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldownSlots: number;
  /** Most main positions open at once. */
  maxMain: number;
  /** Probes. */
  probeSol: number;
  probeMinDistinctBuyers: number;
  probeMinReserveSol: number;
  probeTake: number;
  probeStop: number;
  probeTimeCapSlots: number;
  maxProbeOpen: number;
  maxProbeBuysPerBatch: number;
  /** Start probing at this share of the 6h window (elapsed block time). */
  probeAfterFrac: number;
  /** Catch-up (relaxed probe filter) at this share of the window. */
  catchUpFrac: number;
  /** Stop main entries after this many elapsed seconds (last 20 min). */
  stopEntriesSecs: number;
  /** Stop new entries if equity falls this far below its peak (fraction). */
  equityHaltDrawdown: number;
}

// The settings main.ts trades with. Tuned on the kit's REAL dev window
// with grade-local (32 graded variants across 3 rounds; full table in
// tests/sweep/results.csv). The winning region is flat, not a spike:
// minAge 1-2 slots, momentumWindow 3-10 slots, one entry per coin, tight
// stops and a 150-slot cap all beat cash (+0.017..+0.023 SOL), while the
// original slow settings lost -0.026 SOL. Flat regions preferred over any
// single best cell (the final window is hidden, so no threshold is tuned
// to one tape); the applied values sit at the centre of the flat region.
export const DEFAULT_PARAMS: Params = {
  stakeSol: 0.2,
  minBuySol: 0.01,
  maxBuySol: 0.3,
  minAge: 1,
  maxAge: 300,
  minDistinctBuyers: 4,
  minEarlyBuySol: 1.0,
  maxSellShare: 0.35,
  maxTopBuyerShare: 0.4,
  creatorBuyMinSol: 0.05,
  creatorBuyMaxSol: 1.0,
  minGain: 0.05,
  maxGain: 0.8,
  minRealReserveSol: 1.5,
  minMomentum: 0.01,
  momentumWindow: 5,
  maxMomentum: 0.15,
  takeProfit: 0.2,
  trailingArm: 0.1,
  trailingDrop: 0.2,
  hardStop: -0.06,
  timeCapSlots: 150,
  buySlipBps: 1500,
  maxEntriesPerCoin: 1,
  cooldownSlots: 150,
  maxMain: 5,
  probeSol: 0.01,
  probeMinDistinctBuyers: 3,
  probeMinReserveSol: 1.5,
  probeTake: 0.03,
  probeStop: -0.03,
  probeTimeCapSlots: 60,
  maxProbeOpen: 3,
  maxProbeBuysPerBatch: 3,
  probeAfterFrac: 0.3,
  catchUpFrac: 0.6,
  stopEntriesSecs: 20400,
  equityHaltDrawdown: 0.25,
};

const LAMPORTS = 1e9;
const WINDOW_SECS = 21600; // 6h replay window

interface PriceMark {
  slot: number;
  price: number;
}

interface Tape {
  created: number | null;
  createPrice: number;
  lastPrice: number;
  marks: PriceMark[];
  buySol: number;
  sellSol: number;
  distinctBuyers: Set<string>;
  buyerTotals: Map<string, number>;
  creator: string | null;
  creatorBuySol: number;
  creatorSold: boolean;
  entries: number;
  lastExit: number;
}

interface Held {
  opened: number;
  peakValue: number;
  invested: number;
  tookHalf: boolean;
  probe: boolean;
  entryBuySol: number;
  entrySellSol: number;
  lastValue: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  let equityPeak = 10;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = {
        created: null,
        createPrice: 0,
        lastPrice: 0,
        marks: [],
        buySol: 0,
        sellSol: 0,
        distinctBuyers: new Set(),
        buyerTotals: new Map(),
        creator: null,
        creatorBuySol: 0,
        creatorSold: false,
        entries: 0,
        lastExit: -1e12,
      };
      tapes.set(mint, t);
    }
    return t;
  };

  const priceOf = (curve: { virtual_quote_reserves: bigint; virtual_token_reserves: bigint }): number => {
    const vq = Number(curve.virtual_quote_reserves);
    const vt = Number(curve.virtual_token_reserves);
    return vt > 0 ? vq / vt : 0;
  };

  const priceAtOrBefore = (t: Tape, slot: number): number => {
    let best = -1;
    for (const m of t.marks) {
      if (m.slot <= slot && m.price > 0) best = m.price;
    }
    return best;
  };

  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRealReserveSol) return false;
    if (t.created === null || now - t.created < p.minAge || now - t.created > p.maxAge) return false;
    if (t.distinctBuyers.size < p.minDistinctBuyers) return false;
    if (t.buySol < p.minEarlyBuySol) return false;
    if (t.buySol > 0 && t.sellSol / t.buySol > p.maxSellShare) return false;
    let top = 0;
    for (const v of t.buyerTotals.values()) if (v > top) top = v;
    if (t.buySol > 0 && top / t.buySol > p.maxTopBuyerShare) return false;
    if (t.creatorBuySol < p.creatorBuyMinSol || t.creatorBuySol > p.creatorBuyMaxSol) return false;
    if (t.creatorSold) return false;
    if (t.createPrice <= 0 || t.lastPrice <= 0) return false;
    const gain = t.lastPrice / t.createPrice - 1;
    if (gain < p.minGain || gain > p.maxGain) return false;
    const old = priceAtOrBefore(t, now - p.momentumWindow);
    if (old > 0) {
      const mom = t.lastPrice / old - 1;
      if (mom < p.minMomentum || mom > p.maxMomentum) return false;
    }
    return true;
  };

  const probeSignal = (t: Tape, now: number, rqSol: number, relaxed: boolean): boolean => {
    if (t.created === null || now - t.created < p.minAge) return false;
    if (t.distinctBuyers.size < p.probeMinDistinctBuyers) return false;
    if (t.buySol <= 0) return false;
    if (t.creatorSold) return false;
    if (rqSol < p.probeMinReserveSol) return false;
    if (t.createPrice <= 0 || t.lastPrice <= 0) return false;
    const gain = t.lastPrice / t.createPrice - 1;
    if (relaxed) {
      if (t.buySol > 0 && t.sellSol / t.buySol > 0.65) return false;
      if (gain < -0.5 || gain > 0.5) return false;
      return true;
    }
    if (t.buySol > 0 && t.sellSol / t.buySol > 0.5) return false;
    if (gain < -0.2 || gain > 0.15) return false;
    const old = priceAtOrBefore(t, now - p.momentumWindow);
    if (old > 0) {
      const mom = t.lastPrice / old - 1;
      if (mom < 0 || mom > 0.05) return false;
    }
    return true;
  };

  return {
    onHello(state: BotState): void {
      equityPeak = Number(state.hello.capital.lamports) / LAMPORTS;
    },
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const curveFee = (state.hello.fees.protocol_bps_fallback + state.hello.fees.creator_bps_fallback) / 10000;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;
      const traded = new Set<Pubkey>();

      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.creator;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.createPrice = price;
          t.lastPrice = price;
          t.marks.push({ slot: e.slot, price });
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.lastPrice = price;
          t.marks.push({ slot: e.slot, price });
          if (e.is_buy) {
            t.buySol += sol;
            t.distinctBuyers.add(e.user);
            t.buyerTotals.set(e.user, (t.buyerTotals.get(e.user) ?? 0) + sol);
            if (t.creator !== null && e.user === t.creator) t.creatorBuySol += sol;
          } else {
            t.sellSol += sol;
            if (t.creator !== null && e.user === t.creator) t.creatorSold = true;
          }
          traded.add(e.mint);
        }
        // CompleteEvent: the shim marks the curve complete; nothing to record here.
      }
      // Prune price marks older than the momentum lookback (+10 slots slack).
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.marks.length && t.marks[cut]!.slot <= now - (p.momentumWindow + 10)) cut++;
        if (cut > 0) t.marks.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const elapsed = firstTime !== null && lastTime !== null ? lastTime - firstTime : WINDOW_SECS / 2;
      const nearEnd = elapsed >= p.stopEntriesSecs;

      const positionValue = (mint: Pubkey): number => {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined || curve === undefined) return 0;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        if (vt + tokens <= 0) return 0;
        return ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - curveFee) - tx;
      };

      // Equity (cash + position values) for the drawdown halt.
      let equity = Number(state.cash) / LAMPORTS;
      for (const mint of state.positions.keys()) equity += Math.max(0, positionValue(mint));
      if (equity > equityPeak) equityPeak = equity;
      const halted = equity < equityPeak * (1 - p.equityHaltDrawdown);

      // 1) Exits first (never blocked by the equity halt).
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.invested > 0) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        if (curve === undefined || curve.complete) continue;
        const value = positionValue(mint);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (cost <= 0) continue;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        const pnl = value / cost - 1;
        const peakPnl = h.peakValue / cost - 1;
        let sellAll = false;
        let sellHalf = false;
        if (h.probe) {
          if (pnl >= p.probeTake || pnl <= p.probeStop) sellAll = true;
          else if (now - h.opened >= p.probeTimeCapSlots) sellAll = true;
          else if (pnl <= p.hardStop) sellAll = true;
        } else if (pnl <= p.hardStop) sellAll = true;
        else if (now - h.opened >= p.timeCapSlots) sellAll = true;
        else if (peakPnl >= p.trailingArm && peakPnl - pnl >= p.trailingDrop) sellAll = true;
        else if (!h.tookHalf && pnl >= p.takeProfit) sellHalf = true;
        if (!sellAll && !sellHalf && !h.probe) {
          const t = tapeOf(mint);
          const buySince = t.buySol - h.entryBuySol;
          const sellSince = t.sellSol - h.entrySellSol;
          if (sellSince > 0 && (buySince <= 0 || sellSince / buySince > 0.8)) sellAll = true;
        }
        if (!sellAll && !sellHalf) continue;
        if (pendingByMint.has(mint)) {
          let sellPending = false;
          for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        const tokens = sellAll ? pos.token_amount : (BigInt(pos.token_amount) / 2n).toString();
        if (BigInt(tokens) <= 0n) continue;
        orders.push({ side: 'sell', mint, token_amount: tokens, max_slippage_bps: 10000 });
        if (sellHalf) h.tookHalf = true;
      }

      // 2) Probe round trips: sell the whole probe as soon as its buy has landed.
      // Skip a mint section 1 already sold in this batch (a second sell of the
      // same tokens would only be rejected / fail and waste tx fees).
      const soldThisBatch = new Set<Pubkey>(orders.map((o) => o.mint));
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint) || soldThisBatch.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
        if (!selling) probes.set(mint, true);
      }

      // 3) Main entries, unless halted, full, or at the end of the window.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMain - held.size;
      if (!halted && !nearEnd && slotsLeft > 0 && mainLeft > 0 && orders.length < cap) {
        const candidates: Pubkey[] = [];
        for (const mint of traded) {
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          if (pendingByMint.has(mint) || probes.has(mint) || held.has(mint)) continue;
          const t = tapes.get(mint)!;
          if (t.entries >= p.maxEntriesPerCoin || now - t.lastExit < p.cooldownSlots) continue;
          const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
          if (!entrySignal(t, now, rqSol)) continue;
          candidates.push(mint);
        }
        candidates.sort((a, b) => {
          const ta = tapes.get(a)!;
          const tb = tapes.get(b)!;
          const ca = (ta.created ?? 0) - (tb.created ?? 0);
          if (ca !== 0) return ca;
          return a < b ? -1 : 1;
        });
        for (const mint of candidates) {
          if (slotsLeft <= 0 || mainLeft <= 0 || orders.length >= cap) break;
          const curve = state.curves.get(mint)!;
          const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
          let amount = Math.min(p.stakeSol, p.maxBuySol, capSol);
          if (amount > free - tx) amount = free - tx;
          if (amount < p.minBuySol) continue;
          const lamports = BigInt(Math.floor(amount * LAMPORTS));
          if (lamports <= 0n) continue;
          orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
          const t = tapes.get(mint)!;
          held.set(mint, {
            opened: now,
            peakValue: 0,
            invested: amount,
            tookHalf: false,
            probe: false,
            entryBuySol: t.buySol,
            entrySellSol: t.sellSol,
            lastValue: 0,
          });
          t.entries++;
          free -= amount + tx;
          slotsLeft--;
          mainLeft--;
        }
      }

      // 4) Guardrail probes: guarantee >= 20 distinct mints with >= 0.01 SOL
      // round trips. Only in the back part of the window (elapsed block time).
      const trips = myCoins.size;
      const fracDone = elapsed / WINDOW_SECS;
      if (trips < 20 && fracDone >= p.probeAfterFrac && !nearEnd) {
        const catchUp = fracDone >= p.catchUpFrac;
        const maxOpen = catchUp ? 4 : p.maxProbeOpen;
        const maxBuys = catchUp ? 4 : p.maxProbeBuysPerBatch;
        let openProbes = 0;
        for (const po of state.pending.values()) if (po.order.side === 'buy' && probes.has(po.order.mint)) openProbes++;
        for (const mint of probes.keys()) if (state.positions.has(mint)) openProbes++;
        let buysThisBatch = 0;
        const cands: Pubkey[] = [];
        for (const mint of traded) {
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          if (pendingByMint.has(mint) || probes.has(mint) || held.has(mint) || state.positions.has(mint)) continue;
          if (myCoins.has(mint)) continue;
          const t = tapes.get(mint)!;
          const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
          if (!probeSignal(t, now, rqSol, catchUp)) continue;
          cands.push(mint);
        }
        cands.sort((a, b) => {
          const ra = Number(state.curves.get(a)!.real_quote_reserves);
          const rb = Number(state.curves.get(b)!.real_quote_reserves);
          if (rb !== ra) return rb - ra;
          return a < b ? -1 : 1;
        });
        for (const mint of cands) {
          if (openProbes >= maxOpen || buysThisBatch >= maxBuys || orders.length >= cap) break;
          if (state.committedPositionCount() >= state.hello.caps.max_open_positions) break;
          if (p.probeSol > free - tx) break;
          if (p.probeSol > Number(state.maxBuyLamports(mint)) / LAMPORTS) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
          probes.set(mint, false);
          const t = tapes.get(mint)!;
          held.set(mint, {
            opened: now,
            peakValue: 0,
            invested: p.probeSol,
            tookHalf: false,
            probe: true,
            entryBuySol: t.buySol,
            entrySellSol: t.sellSol,
            lastValue: 0,
          });
          free -= p.probeSol + tx;
          openProbes++;
          buysThisBatch++;
        }
      }
      return orders;
    },
  };
}
