import { prisma } from "./db";
import { getFxRates, getQuotes } from "./market";
import { assetAverageCost, convert, effectiveUnitCost, fxRate, percentChange, remainingQty } from "./portfolio-math";

import type { LotRow, PortfolioResponse, PositionRow, TransactionRow } from "./types";

export async function loadSettings(userId: string) {
  const existing = await prisma.userSettings.findUnique({ where: { userId } });
  if (existing) return existing;
  return prisma.userSettings.create({ data: { userId } });
}

type TxWithAllocations = {
  id: string;
  type: string;
  date: Date;
  amount: number;
  pricePerUnit: number;
  fees: number;
  buyingCurrency: string;
  notes: string | null;
  isArchived: boolean;
  archivedAt: Date | null;
  soldAllocations: {
    quantityAllocated: number;
    sellTransaction: { isArchived: boolean; pricePerUnit: number; amount: number; fees: number; buyingCurrency: string };
  }[];
  buyAllocations: {
    quantityAllocated: number;
    buyTransaction: { isArchived: boolean; pricePerUnit: number; amount: number; fees: number; buyingCurrency: string; date: Date };
  }[];
};

const txInclude = {
  soldAllocations: { include: { sellTransaction: true } },
  buyAllocations: { include: { buyTransaction: true } },
} as const;

/** Realized P&L of one SELL in the preferred currency (pro-rata sell fees per lot). */
function sellRealizedPref(tx: TxWithAllocations, fx: Record<string, number>, pref: string): number {
  let total = 0;
  for (const a of tx.buyAllocations) {
    if (a.buyTransaction.isArchived) continue;
    const allocShare = tx.amount > 0 ? a.quantityAllocated / tx.amount : 0;
    const sellPricePref = convert(tx.pricePerUnit, tx.buyingCurrency, pref, fx);
    const buyCostPref = convert(a.buyTransaction.pricePerUnit, a.buyTransaction.buyingCurrency, pref, fx);
    const buyFeesPref = convert(a.buyTransaction.fees, a.buyTransaction.buyingCurrency, pref, fx);
    const unitCost = effectiveUnitCost(buyCostPref, buyFeesPref, a.buyTransaction.amount);
    const proRataSellFees = convert(tx.fees * allocShare, tx.buyingCurrency, pref, fx);
    total += (sellPricePref - unitCost) * a.quantityAllocated - proRataSellFees;
  }
  return total;
}

function targetSignal(
  spot: number | null,
  targetBuy: number | null,
  targetSell: number | null
): PositionRow["targetSignal"] {
  if (spot == null) return "NONE";
  const near = (target: number | null) => target != null && target > 0 ? Math.abs(spot - target) / target <= 0.05 : false;
  const past = (target: number | null) => target != null && target > 0 ? spot <= target : false;
  const pastSell = (target: number | null) => target != null && target > 0 ? spot >= target : false;
  if (past(targetBuy)) return "AT_BUY";
  if (pastSell(targetSell)) return "AT_SELL";
  if (near(targetBuy)) return "NEAR_BUY";
  if (near(targetSell)) return "NEAR_SELL";
  return "NONE";
}

export async function getPortfolio(userId: string, refresh = false): Promise<PortfolioResponse> {
  const settings = await loadSettings(userId);
  const pref = settings.preferredCurrency;

  const positions = await prisma.assetPosition.findMany({
    where: { userId, isArchived: false },
    include: { transactions: { include: txInclude } },
    orderBy: [{ ticker: "asc" }],
  });
  const archivedPositions = await prisma.assetPosition.findMany({
    where: { userId, isArchived: true },
    orderBy: { archivedAt: "desc" },
  });

  const tickers = positions.map((p) => p.ticker);
  const currencies = new Set<string>([pref, "THB"]); // THB always requested so buying cost can show a real-time THB line
  for (const p of positions) {
    currencies.add(p.buyingCurrency);
    for (const tx of p.transactions) currencies.add(tx.buyingCurrency);
  }
  const quotes = await getQuotes(tickers, refresh);

  const pairs: { from: string; to: string }[] = [];
  for (const c of currencies) pairs.push({ from: c, to: pref });
  for (const q of Object.values(quotes)) if (q.currency) pairs.push({ from: q.currency, to: pref });
  const fx = await getFxRates(pairs, refresh);

  const rateFor = (from: string, to: string) => fxRate(from, to, fx) ?? 1;

  // ---- per-position rows ----
  const rows: PositionRow[] = [];
  let totalValue = 0;
  let totalCost = 0;
  let totalRealized = 0;
  let totalToday = 0;
  let totalPrevValue = 0;

  const built = positions.map((p) => {
    const buys = p.transactions.filter((t) => t.type === "BUY" && !t.isArchived) as TxWithAllocations[];
    const sells = p.transactions.filter((t) => t.type === "SELL" && !t.isArchived) as TxWithAllocations[];

    const lots: LotRow[] = buys.map((b) => {
      const allocated = b.soldAllocations
        .filter((a) => !a.sellTransaction.isArchived)
        .reduce((s, a) => s + a.quantityAllocated, 0);
      const rem = remainingQty(b.amount, allocated);
      const eff = effectiveUnitCost(b.pricePerUnit, b.fees, b.amount);
      const effPref = effectiveUnitCost(
        convert(b.pricePerUnit, b.buyingCurrency, pref, fx),
        convert(b.fees, b.buyingCurrency, pref, fx),
        b.amount
      );

      let realized = 0;
      for (const a of b.soldAllocations) {
        if (a.sellTransaction.isArchived) continue;
        const sell = a.sellTransaction;
        const share = sell.amount > 0 ? a.quantityAllocated / sell.amount : 0;
        realized +=
          (convert(sell.pricePerUnit, sell.buyingCurrency, pref, fx) - effPref) * a.quantityAllocated -
          convert(sell.fees * share, sell.buyingCurrency, pref, fx);
      }

      const spot = quotes[p.ticker]?.price ?? null;
      const spotPref = spot != null ? convert(spot, quotes[p.ticker]?.currency ?? p.buyingCurrency, pref, fx) : null;
      const costPref = convert(rem * eff, b.buyingCurrency, pref, fx);

      return {
        id: b.id,
        positionId: p.id,
        date: b.date.toISOString(),
        originalQty: b.amount,
        remainingQty: rem,
        pricePerUnit: b.pricePerUnit,
        fees: b.fees,
        currency: b.buyingCurrency,
        effectiveUnitCost: eff,
        effectiveUnitCostPref: effPref,
        costBasis: rem * eff,
        costBasisPref: costPref,
        realizedPnlPref: realized,
        unrealizedPnlPref: spotPref != null ? (spotPref - effPref) * rem : 0,
        unrealizedPct: spotPref != null && effPref > 0 ? percentChange(spotPref * rem, costPref) : 0,
        status: rem > 0 ? "OPEN" : "CLOSED",
        hasActiveSells: b.soldAllocations.some((a) => !a.sellTransaction.isArchived),
      } satisfies LotRow;
    });

    const openLots = lots.filter((l) => l.remainingQty > 0);
    const netQty = openLots.reduce((s, l) => s + l.remainingQty, 0);
    const avgCostNative = assetAverageCost(openLots);
    const avgCostPref =
      netQty > 0 ? openLots.reduce((s, l) => s + l.remainingQty * l.effectiveUnitCost * rateFor(l.currency, pref), 0) / netQty : 0;
    const costBasisPref = lots.reduce((s, l) => s + l.costBasisPref, 0);
    const realizedPref = sells.reduce((s, tx) => s + sellRealizedPref(tx as TxWithAllocations, fx, pref), 0);
    // Original price of units still held (fees excluded — they live in the Fees column).
    // Open-lot fees are pro-rated by remaining qty, so buyingCost + fees === costBasis exactly.
    const buyingCostNative = lots.reduce((s, l) => s + l.remainingQty * l.pricePerUnit, 0);
    const feesNative = lots.reduce((s, l) => s + (l.fees * l.remainingQty) / l.originalQty, 0);
    const buyingCostThb = convert(buyingCostNative, p.buyingCurrency, "THB", fx);

    const q = quotes[p.ticker];
    const spot = q?.price ?? null;
    const spotCurrency = q?.currency ?? p.buyingCurrency;
    const spotPref = spot != null ? convert(spot, spotCurrency, pref, fx) : null;
    const prevPref = q?.prevClose != null ? convert(q.prevClose, spotCurrency, pref, fx) : null;
    const marketValue = spotPref != null ? spotPref * netQty : 0;
    const prevValue = prevPref != null ? prevPref * netQty : 0;

    const row: PositionRow = {
      id: p.id,
      ticker: p.ticker,
      name: p.name,
      assetClass: p.assetClass,
      group: p.group,
      brokerName: p.brokerName,
      accountType: p.accountType,
      buyingCurrency: p.buyingCurrency,
      positionStance: p.positionStance,
      targetBuyPrice: p.targetBuyPrice,
      targetSellPrice: p.targetSellPrice,
      netQty,
      buyingCostNative,
      buyingCostThb,
      feesNative,
      avgCostNative,
      avgCostPref,
      costBasisNative: lots.reduce((s, l) => s + l.costBasis, 0),
      costBasisPref,
      marketValuePref: marketValue,
      unrealizedPnlPref: marketValue - costBasisPref,
      unrealizedPct: percentChange(marketValue, costBasisPref),
      realizedPnlPref: realizedPref,
      weight: 0,
      todayGainPref: marketValue - prevValue,
      todayGainPct: prevValue > 0 ? (marketValue - prevValue) / prevValue : 0,
      targetSignal: targetSignal(spot, p.targetBuyPrice, p.targetSellPrice),
      spot: {
        price: spot,
        pricePref: spotPref,
        prevClose: q?.prevClose ?? null,
        changePercent: q?.changePercent ?? null,
        currency: spotCurrency,
        stale: q?.stale ?? false,
        at: q?.at ?? 0,
      },
      lots,
    };

    totalValue += marketValue;
    totalCost += costBasisPref;
    totalRealized += realizedPref;
    totalToday += marketValue - prevValue;
    totalPrevValue += prevValue;

    return row;
  });

  for (const row of built) row.weight = row.marketValuePref / totalValue;

  rows.push(...built);

  return {
    preferredCurrency: pref,
    refreshIntervalMs: settings.refreshIntervalMs,
    lastUpdated: new Date().toISOString(),
    totals: {
      marketValuePref: totalValue,
      costBasisPref: totalCost,
      unrealizedPnlPref: totalValue - totalCost,
      unrealizedPct: percentChange(totalValue, totalCost),
      realizedPnlPref: totalRealized,
      todayGainPref: totalToday,
      todayGainPct: totalPrevValue > 0 ? totalToday / totalPrevValue : 0,
    },
    positions: rows,
    archivedPositions: archivedPositions.map((p) => ({
      id: p.id,
      ticker: p.ticker,
      name: p.name,
      brokerName: p.brokerName,
      accountType: p.accountType,
      archivedAt: p.archivedAt?.toISOString() ?? null,
    })),
    quotes,
    fx,
  };
}

export async function getTransactions(userId: string, archived: boolean | null): Promise<TransactionRow[]> {
  const where = { userId, ...(archived === null ? {} : { isArchived: archived }) };
  const settings = await loadSettings(userId);
  const pref = settings.preferredCurrency;

  const txs = await prisma.transaction.findMany({
    where,
    include: {
      position: true,
      buyAllocations: { include: { buyTransaction: true } },
      soldAllocations: { include: { sellTransaction: { select: { isArchived: true } } } },
    },
    orderBy: { date: "desc" },
  });

  const currencies = new Set<string>([pref]);
  for (const t of txs) {
    currencies.add(t.buyingCurrency);
    currencies.add(t.position.buyingCurrency);
  }
  const fx = await getFxRates([...currencies].map((c) => ({ from: c, to: pref })));

  return txs.map((t) => {
    const allocatedActive =
      t.type === "BUY"
        ? t.soldAllocations
            .filter((a) => !a.sellTransaction.isArchived)
            .reduce((s, a) => s + a.quantityAllocated, 0)
        : 0;
    return {
      id: t.id,
      positionId: t.positionId,
      ticker: t.position.ticker,
      assetName: t.position.name,
      brokerName: t.position.brokerName,
      accountType: t.position.accountType,
      type: t.type as "BUY" | "SELL",
      date: t.date.toISOString(),
      amount: t.amount,
      remainingQty: t.type === "BUY" ? remainingQty(t.amount, allocatedActive) : 0,
      pricePerUnit: t.pricePerUnit,
      fees: t.fees,
      buyingCurrency: t.buyingCurrency,
      notes: t.notes,
      isArchived: t.isArchived,
      archivedAt: t.archivedAt?.toISOString() ?? null,
      realizedPnlPref: t.type === "SELL" ? sellRealizedPref(t as unknown as TxWithAllocations, fx, pref) : 0,
      lotsUsed: t.buyAllocations.map((a) => ({
        buyLotDate: a.buyTransaction.date.toISOString(),
        buyPricePerUnit: a.buyTransaction.pricePerUnit,
        quantity: a.quantityAllocated,
      })),
    };
  });
}
