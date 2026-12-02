import type { QuoteRecord } from "./market";

export interface LotRow {
  /** BUY transaction id */
  id: string;
  /** Position the lot belongs to */
  positionId: string;
  date: string;
  originalQty: number;
  remainingQty: number;
  pricePerUnit: number;
  fees: number;
  currency: string;
  /** pricePerUnit + fees / originalQty (buying currency) */
  effectiveUnitCost: number;
  /** same, converted to the preferred currency */
  effectiveUnitCostPref: number;
  costBasis: number;
  /** below figures converted to the preferred currency */
  costBasisPref: number;
  realizedPnlPref: number;
  unrealizedPnlPref: number;
  unrealizedPct: number;
  status: "OPEN" | "CLOSED";
  hasActiveSells: boolean;
}

export interface PositionRow {
  id: string;
  ticker: string;
  name: string;
  assetClass: string | null;
  brokerName: string;
  accountType: string;
  buyingCurrency: string;
  positionStance: string;
  targetBuyPrice: number | null;
  targetSellPrice: number | null;
  group: string | null;
  netQty: number;
  /** Σ open lots (remainingQty × pricePerUnit) — original price paid for units still held, in buying currency (fees excluded) */
  buyingCostNative: number;
  /** same, converted to THB at current rates */
  buyingCostThb: number;
  /** fees still embedded in open lots (pro-rata by remaining qty), in buying currency */
  feesNative: number;
  avgCostNative: number;
  avgCostPref: number;
  /** Σ lot cost basis in each lot's own buying currency (display figure) */
  costBasisNative: number;
  costBasisPref: number;
  marketValuePref: number;
  unrealizedPnlPref: number;
  unrealizedPct: number;
  realizedPnlPref: number;
  weight: number;
  todayGainPref: number;
  todayGainPct: number;
  targetSignal: "NONE" | "NEAR_BUY" | "AT_BUY" | "NEAR_SELL" | "AT_SELL";
  spot: {
    price: number | null;
    pricePref: number | null;
    prevClose: number | null;
    changePercent: number | null;
    currency: string | null;
    stale: boolean;
    at: number;
  };
  lots: LotRow[];
}

export interface ArchivedPositionRow {
  id: string;
  ticker: string;
  name: string;
  brokerName: string;
  accountType: string;
  archivedAt: string | null;
}

export interface PortfolioResponse {
  preferredCurrency: string;
  refreshIntervalMs: number;
  lastUpdated: string;
  totals: {
    marketValuePref: number;
    costBasisPref: number;
    unrealizedPnlPref: number;
    unrealizedPct: number;
    realizedPnlPref: number;
    todayGainPref: number;
    todayGainPct: number;
  };
  positions: PositionRow[];
  archivedPositions: ArchivedPositionRow[];
  quotes: Record<string, QuoteRecord>;
  fx: Record<string, number>;
}

export interface TransactionRow {
  id: string;
  positionId: string;
  ticker: string;
  assetName: string;
  brokerName: string;
  accountType: string;
  type: "BUY" | "SELL";
  date: string;
  amount: number;
  remainingQty: number;
  pricePerUnit: number;
  fees: number;
  buyingCurrency: string;
  notes: string | null;
  isArchived: boolean;
  archivedAt: string | null;
  realizedPnlPref: number;
  lotsUsed: { buyLotDate: string; buyPricePerUnit: number; quantity: number }[];
}
