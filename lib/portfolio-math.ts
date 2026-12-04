// Pure portfolio math. No I/O, no framework — safe to import from client and server.

export interface LotInput {
  /** BUY transaction id */
  id: string;
  date: string;
  originalQty: number;
  /** Units still available to sell (non-archived allocations subtracted) */
  remainingQty: number;
  pricePerUnit: number;
  fees: number;
  currency: string;
  isArchived: boolean;
}

export interface LotView extends LotInput {
  /** BuyPricePerUnit + BuyFees / OriginalBuyQty */
  effectiveUnitCost: number;
  /** Realized P&L already locked in by active SELL allocations against this lot */
  realizedPnl: number;
  /** Σ(LotRemainingQty × LotEffectiveUnitCost) */
  costBasis: number;
  status: "OPEN" | "CLOSED";
}

export interface AllocationInput {
  buyLotId: string;
  quantity: number;
}

export type LotStrategy = "FIFO" | "LIFO" | "LOWEST_COST" | "HIGHEST_GAIN";

/** LotEffectiveUnitCost = BuyPricePerUnit + BuyFees / OriginalBuyQty */
export function effectiveUnitCost(pricePerUnit: number, fees: number, originalQty: number): number {
  if (originalQty <= 0) return pricePerUnit;
  return pricePerUnit + fees / originalQty;
}

/** remainingAmount = buy.amount - Σ(active sellAllocations.quantityAllocated) */
export function remainingQty(originalQty: number, activeAllocated: number): number {
  return round8(originalQty - activeAllocated);
}

/** AssetAvgCost = Σ(LotRemainingQty × LotEffectiveUnitCost) / Σ(LotRemainingQty) */
export function assetAverageCost(lots: Pick<LotView, "remainingQty" | "effectiveUnitCost">[]): number {
  const open = lots.filter((l) => l.remainingQty > 0);
  const qty = open.reduce((s, l) => s + l.remainingQty, 0);
  if (qty <= 0) return 0;
  return open.reduce((s, l) => s + l.remainingQty * l.effectiveUnitCost, 0) / qty;
}

export function unrealizedPnl(netQty: number, spotPrice: number, avgCost: number): number {
  return (spotPrice - avgCost) * netQty;
}

/** Lot-level realized P&L on SELL: (SellPrice - LotEffectiveUnitCost) × AllocatedQty - ProportionalSellFees */
export function allocationRealizedPnl(
  sellPrice: number,
  lotEffectiveUnitCost: number,
  quantity: number,
  proRataSellFees: number
): number {
  return (sellPrice - lotEffectiveUnitCost) * quantity - proRataSellFees;
}

/** Total realized P&L across a set of allocations (proRataFees = share of the sell's fees per allocation). */
export function realizedPnlTotal(
  entries: { sellPrice: number; lotEffectiveUnitCost: number; quantity: number; proRataFees: number }[]
): number {
  return entries.reduce((s, e) => s + allocationRealizedPnl(e.sellPrice, e.lotEffectiveUnitCost, e.quantity, e.proRataFees), 0);
}

export function percentChange(current: number, costBasis: number): number {
  if (costBasis === 0) return 0;
  return (current - costBasis) / costBasis;
}

/** Annualized volatility (252 trading days) from daily closes' log returns. Null when fewer than 2 samples. */
export function annualizedVol(closes: number[]): number | null {
  if (closes.length < 2) return null;
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > 0 && closes[i - 1] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  if (rets.length < 2) return null;
  const mean = rets.reduce((s, r) => s + r, 0) / rets.length;
  const variance = rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(252);
}

export interface FibSwing {
  swingHigh: number;
  swingLow: number;
  floor: number;
  ceiling: number;
}

/**
 * Fibonacci levels of a price swing: floor = 61.8% retracement (H − 0.618×range),
 * ceiling = 1.618 extension (L + 1.618×range ≡ H + 0.618×range).
 * shortcut: fixed 0.618/1.618 grid — add ratios as params when users want other levels.
 */
export function fibonacciSwing(swingHigh: number, swingLow: number): FibSwing {
  const range = swingHigh - swingLow;
  return {
    swingHigh,
    swingLow,
    floor: swingHigh - 0.618 * range,
    ceiling: swingLow + 1.618 * range,
  };
}

/**
 * Black–Scholes / geometric-Brownian-motion price band over `horizonDays` at a two-sided
 * normal quantile `z`: S·exp((r−σ²/2)T ∓ zσ√T). Floor = buy zone, ceiling = sell zone.
 * shortcut: r defaults to 0 (risk-free ~0 over short horizons); pass a rate for long horizons.
 */
export function priceBand(
  spot: number,
  sigma: number,
  horizonDays: number,
  z: number,
  r = 0
): { floor: number; ceiling: number } {
  const t = horizonDays / 365;
  const drift = (r - 0.5 * sigma * sigma) * t;
  const width = z * sigma * Math.sqrt(t);
  return { floor: spot * Math.exp(drift - width), ceiling: spot * Math.exp(drift + width) };
}

export function portfolioWeight(assetValue: number, totalValue: number): number {
  if (totalValue === 0) return 0;
  return assetValue / totalValue;
}

/**
 * FX: FROM→TO rate from a map of Yahoo-style pairs (e.g. "USDTHB" -> 35.5).
 * Direct pair, identity, or triangulated through USD.
 */
export function fxRate(from: string, to: string, rates: Record<string, number>): number | null {
  const f = from.toUpperCase();
  const t = to.toUpperCase();
  if (f === t) return 1;
  const direct = rates[`${f}${t}`];
  if (direct) return direct;
  const inverse = rates[`${t}${f}`];
  if (inverse) return 1 / inverse;
  const leg1 = pairRate(f, "USD", rates);
  const leg2 = pairRate("USD", t, rates);
  if (leg1 !== null && leg2 !== null) return leg1 * leg2;
  return null;
}

/** Rate for from->to using a direct or inverse quote, else null. */
function pairRate(from: string, to: string, rates: Record<string, number>): number | null {
  if (from === to) return 1;
  const direct = rates[`${from}${to}`];
  if (direct) return direct;
  const inverse = rates[`${to}${from}`];
  if (inverse) return 1 / inverse;
  return null;
}

/** Convert an amount, falling back to 1:1 when no rate is available. */
export function convert(amount: number, from: string, to: string, rates: Record<string, number>): number {
  const rate = fxRate(from, to, rates);
  if (rate === null) return amount;
  return amount * rate;
}

/**
 * Choose which open lots a sell draws from: FIFO (oldest first), LIFO (newest first),
 * LOWEST_COST (cheapest first = biggest gain), HIGHEST_GAIN (most profitable first at the given sell price).
 * Returns allocations plus the projected realized P&L (sell fees excluded — the caller adds them).
 */
export type PickableLot = Pick<LotView, "id" | "date" | "remainingQty" | "effectiveUnitCost">;

export function pickLots(
  lots: PickableLot[],
  quantity: number,
  strategy: LotStrategy,
  sellPrice: number
): { buyLotId: string; quantity: number }[] {
  const open = lots.filter((l) => l.remainingQty > 0);
  const sorted = [...open];
  switch (strategy) {
    case "FIFO":
      sorted.sort((a, b) => +new Date(a.date) - +new Date(b.date));
      break;
    case "LIFO":
      sorted.sort((a, b) => +new Date(b.date) - +new Date(a.date));
      break;
    case "LOWEST_COST":
      sorted.sort((a, b) => a.effectiveUnitCost - b.effectiveUnitCost);
      break;
    case "HIGHEST_GAIN":
      sorted.sort((a, b) => (sellPrice - b.effectiveUnitCost) - (sellPrice - a.effectiveUnitCost));
      break;
  }
  const out: { buyLotId: string; quantity: number }[] = [];
  let left = round8(quantity);
  for (const lot of sorted) {
    if (left <= 0) break;
    const take = Math.min(left, lot.remainingQty);
    if (take <= 0) continue;
    out.push({ buyLotId: lot.id, quantity: take });
    left = round8(left - take);
  }
  return out;
}

/** Round to 8dp so fractional shares/crypto never drift through arithmetic. */
export function round8(n: number): number {
  return Math.round(n * 1e8) / 1e8;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Allocation sanity: each ≤ lot remaining, sum === sell quantity. Returns an error message or null. */
export function validateAllocations(
  sellQuantity: number,
  allocations: AllocationInput[],
  lots: Pick<LotView, "id" | "remainingQty">[]
): string | null {
  const total = allocations.reduce((s, a) => s + a.quantity, 0);
  if (Math.abs(total - sellQuantity) > 1e-6) {
    return `Allocated quantity ${total} must equal sell quantity ${sellQuantity}.`;
  }
  for (const a of allocations) {
    if (a.quantity <= 0) return "Allocations must be positive.";
    const lot = lots.find((l) => l.id === a.buyLotId);
    if (!lot) return `Unknown buy lot ${a.buyLotId}.`;
    if (a.quantity > lot.remainingQty + 1e-8) {
      return `Allocation ${a.quantity} exceeds remaining ${lot.remainingQty} units on that lot.`;
    }
  }
  return null;
}
