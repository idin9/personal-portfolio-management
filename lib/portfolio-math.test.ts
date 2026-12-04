import { describe, expect, it } from "vitest";
import {
  allocationRealizedPnl,
  annualizedVol,
  assetAverageCost,
  convert,
  effectiveUnitCost,
  fibonacciSwing,
  fxRate,
  pickLots,
  priceBand,
  remainingQty,
  unrealizedPnl,
  validateAllocations,
  type LotView,
} from "./portfolio-math";

function lot(id: string, date: string, qty: number, price: number, remaining: number): LotView {
  return {
    id,
    date,
    originalQty: qty,
    remainingQty: remaining,
    pricePerUnit: price,
    fees: 0,
    currency: "USD",
    isArchived: false,
    effectiveUnitCost: effectiveUnitCost(price, 0, qty),
    realizedPnl: 0,
    costBasis: remaining * effectiveUnitCost(price, 0, qty),
    status: remaining > 0 ? "OPEN" : "CLOSED",
  };
}

const lot1 = lot("L1", "2026-07-12", 100, 100, 100);
const lot2 = lot("L2", "2026-11-24", 50, 40, 50);
const spot = 60;

describe("required unit test case: GOOG two-lot scenario", () => {
  it("computes lot effective unit costs", () => {
    expect(effectiveUnitCost(100, 0, 100)).toBe(100);
    expect(effectiveUnitCost(40, 0, 50)).toBe(40);
    expect(effectiveUnitCost(100, 100, 100)).toBe(101);
  });

  it("aggregates 150 units at avg cost 80 with -3,000 (-25%) unrealized", () => {
    const lots = [lot1, lot2];
    const netQty = lots.reduce((s, l) => s + l.remainingQty, 0);
    const avgCost = assetAverageCost(lots);

    expect(netQty).toBe(150);
    expect(avgCost).toBe(80);
    expect(unrealizedPnl(netQty, spot, avgCost)).toBe(-3000);
    expect((spot - avgCost) * netQty / (avgCost * netQty)).toBeCloseTo(-0.25, 6);
  });

  it("lot-level P&L: Lot1 -4,000 (-40%), Lot2 +1,000 (+50%)", () => {
    const l1Pnl = unrealizedPnl(lot1.remainingQty, spot, lot1.effectiveUnitCost);
    const l2Pnl = unrealizedPnl(lot2.remainingQty, spot, lot2.effectiveUnitCost);

    expect(l1Pnl).toBe(-4000);
    expect(l1Pnl / (lot1.effectiveUnitCost * lot1.remainingQty)).toBeCloseTo(-0.4, 6);
    expect(l2Pnl).toBe(1000);
    expect(l2Pnl / (lot2.effectiveUnitCost * lot2.remainingQty)).toBeCloseTo(0.5, 6);
  });

  it("SELL 50 @ 60 into Lot 2 → realized +1,000, Lot 2 closed, Lot 1 untouched", () => {
    const sellQty = 50;
    const sellPrice = 60;
    const allocations = pickLots([lot1, lot2], sellQty, "LOWEST_COST", sellPrice);

    expect(allocations).toEqual([{ buyLotId: "L2", quantity: 50 }]);

    const alloc = allocations[0];
    const lot2After = { ...lot2, remainingQty: remainingQty(lot2.originalQty, alloc.quantity) };
    const realized = allocationRealizedPnl(sellPrice, lot2.effectiveUnitCost, alloc.quantity, 0);

    expect(realized).toBe(1000);
    expect(lot2After.remainingQty).toBe(0);
    expect(lot1.remainingQty).toBe(100);
    expect(validateAllocations(sellQty, allocations, [lot1, lot2])).toBeNull();

    const lotsAfter = [
      { ...lot1, remainingQty: remainingQty(lot1.originalQty, 0) },
      lot2After,
    ];
    const netQty = lotsAfter.reduce((s, l) => s + l.remainingQty, 0);
    const avgCost = assetAverageCost(lotsAfter);

    expect(netQty).toBe(100);
    expect(avgCost).toBe(100); // avg cost jumps back to 100
    expect(unrealizedPnl(netQty, spot, avgCost)).toBe(-4000);
  });

  it("rejects over-allocation and mismatched totals", () => {
    expect(validateAllocations(70, [{ buyLotId: "L1", quantity: 10 }, { buyLotId: "L2", quantity: 50 }], [lot1, lot2])).toMatch(/must equal/);
    expect(validateAllocations(60, [{ buyLotId: "L2", quantity: 60 }], [lot1, lot2])).toMatch(/exceeds remaining/);
  });
});

describe("lot strategies", () => {
  it("FIFO picks the oldest lot, LIFO the newest", () => {
    expect(pickLots([lot1, lot2], 30, "FIFO", 60)[0].buyLotId).toBe("L1");
    expect(pickLots([lot1, lot2], 30, "LIFO", 60)[0].buyLotId).toBe("L2");
  });

  it("never over-allocates across lots", () => {
    const picked = pickLots([lot1, lot2], 200, "FIFO", 60);
    expect(picked.reduce((s, p) => s + p.quantity, 0)).toBe(150);
  });
});

describe("fx conversion", () => {
  const rates = { USDTHB: 35.5, THBUSD: 1 / 35.5, USDEUR: 0.92 };

  it("identity, direct, inverse, and triangulated rates", () => {
    expect(fxRate("USD", "USD", rates)).toBe(1);
    expect(fxRate("USD", "THB", rates)).toBe(35.5);
    expect(fxRate("THB", "USD", rates)).toBeCloseTo(1 / 35.5, 10);
    expect(fxRate("EUR", "THB", rates)).toBeCloseTo((1 / 0.92) * 35.5, 10);
  });

  it("falls back to 1:1 when no path exists", () => {
    expect(fxRate("USD", "XYZ", rates)).toBeNull();
    expect(convert(100, "USD", "XYZ", rates)).toBe(100);
    expect(convert(100, "USD", "THB", rates)).toBe(3550);
  });
});

describe("Black–Scholes price band", () => {
  it("annualizes volatility from daily log returns", () => {
    expect(annualizedVol([100, 100, 100])).toBe(0); // flat series → zero vol
    expect(annualizedVol([100])).toBeNull();
    // each return exactly ln(1.01): sample stddev is 0 → annualized still 0
    const climbing = Array.from({ length: 40 }, (_, i) => 100 * Math.pow(1.01, i));
    expect(annualizedVol(climbing)).toBeCloseTo(0, 10);
    // alternating ±5% moves → strictly positive vol
    const zigzag = Array.from({ length: 41 }, (_, i) => 100 * Math.pow(1.05, i % 2));
    expect(annualizedVol(zigzag)!).toBeGreaterThan(0);
  });

  it("brackets the spot price and is centered on the drift", () => {
    const { floor, ceiling } = priceBand(100, 0.4, 30, 1.6449);
    expect(floor).toBeLessThan(100);
    expect(ceiling).toBeGreaterThan(100);
    // geometric center of the band is spot·exp(drift), not spot itself
    const drift = (0 - 0.5 * 0.4 ** 2) * (30 / 365);
    expect(Math.log(floor / 100) + Math.log(ceiling / 100)).toBeCloseTo(2 * drift, 10);
  });

  it("collapses to the spot price with zero volatility", () => {
    const { floor, ceiling } = priceBand(100, 0, 30, 1.6449);
    expect(floor).toBeCloseTo(100, 10);
    expect(ceiling).toBeCloseTo(100, 10);
  });

  it("widens with horizon", () => {
    const narrow = priceBand(100, 0.4, 7, 1.6449);
    const wide = priceBand(100, 0.4, 90, 1.6449);
    expect(wide.ceiling - wide.floor).toBeGreaterThan(narrow.ceiling - narrow.floor);
  });
});

describe("Fibonacci swing levels", () => {
  it("floor = 61.8% retracement, ceiling = 1.618 extension", () => {
    const { floor, ceiling } = fibonacciSwing(200, 100);
    expect(floor).toBeCloseTo(200 - 0.618 * 100, 10); // 138.2
    expect(ceiling).toBeCloseTo(100 + 1.618 * 100, 10); // 261.8
  });

  it("brackets the swing and keeps floor below ceiling", () => {
    const { floor, ceiling } = fibonacciSwing(150, 120);
    expect(floor).toBeLessThan(150);
    expect(floor).toBeGreaterThan(120);
    expect(ceiling).toBeGreaterThan(150);
  });

  it("collapses to the same price on a flat swing", () => {
    const { floor, ceiling } = fibonacciSwing(100, 100);
    expect(floor).toBe(100);
    expect(ceiling).toBe(100);
  });
});
