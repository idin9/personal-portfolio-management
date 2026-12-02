import YahooFinance from "yahoo-finance2";
import { annualizedVol, priceBand } from "./portfolio-math";

const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] as never });

const TTL_MS = 60_000;

export interface QuoteRecord {
  symbol: string;
  price: number | null;
  prevClose: number | null;
  changePercent: number | null;
  currency: string | null;
  name: string | null;
  /** epoch ms of the last successful fetch */
  at: number;
  /** true when we are serving an expired/failed quote from cache */
  stale: boolean;
}

interface CacheEntry {
  quote: QuoteRecord;
  /** freshness of the underlying data */
  fetchedAt: number;
}

const cache = new Map<string, CacheEntry>();

export const FX_SYMBOL = (from: string, to: string) => `${from.toUpperCase()}${to.toUpperCase()}=X`;
const FX_RE = /^([A-Z]{3})([A-Z]{3})=X$/;

export function parseFxSymbol(symbol: string): { from: string; to: string } | null {
  const m = symbol.match(FX_RE);
  return m ? { from: m[1], to: m[2] } : null;
}

function toRecord(symbol: string, raw: Record<string, unknown>, at: number): QuoteRecord {
  const price = typeof raw.regularMarketPrice === "number" ? raw.regularMarketPrice : null;
  const prevClose = typeof raw.regularMarketPreviousClose === "number" ? raw.regularMarketPreviousClose : null;
  return {
    symbol,
    price,
    prevClose,
    changePercent: price !== null && prevClose ? ((price - prevClose) / prevClose) * 100 : null,
    currency: typeof raw.currency === "string" ? raw.currency : null,
    name: typeof raw.longName === "string" ? raw.longName : typeof raw.shortName === "string" ? raw.shortName : null,
    at,
    stale: false,
  };
}

/**
 * Batched quote fetch with a 60s per-symbol cache.
 * Never throws for individual symbols: failed symbols fall back to their last cached value (stale).
 */
export async function getQuotes(symbols: string[], refresh = false): Promise<Record<string, QuoteRecord>> {
  const unique = [...new Set(symbols.filter(Boolean))];
  const out: Record<string, QuoteRecord> = {};
  const now = Date.now();
  const missing: string[] = [];

  for (const s of unique) {
    const entry = cache.get(s);
    if (!refresh && entry && now - entry.fetchedAt < TTL_MS) {
      out[s] = { ...entry.quote, stale: false };
      continue;
    }
    if (refresh || !entry || now - entry.fetchedAt >= TTL_MS) missing.push(s);
  }

  if (missing.length > 0) {
    try {
      const results = await yf.quote(missing);
      const fetched = Date.now();
      for (const raw of Array.isArray(results) ? results : [results]) {
        const sym = (raw as { symbol?: string }).symbol;
        if (!sym) continue;
        const record = toRecord(sym, raw as Record<string, unknown>, fetched);
        cache.set(sym, { quote: record, fetchedAt: fetched });
        out[sym] = record;
      }
    } catch {
      // fall through to stale cache for anything not returned
    }
  }

  for (const s of missing) {
    if (out[s]) continue;
    const entry = cache.get(s);
    if (entry) out[s] = { ...entry.quote, stale: true };
    else
      out[s] = {
        symbol: s,
        price: null,
        prevClose: null,
        changePercent: null,
        currency: null,
        name: null,
        at: now,
        stale: true,
      };
  }

  return out;
}

/** Direct FX rates, plus USD-triangulated fallbacks for pairs Yahoo does not quote directly. */
export async function getFxRates(
  pairs: { from: string; to: string }[],
  refresh = false
): Promise<Record<string, number>> {
  const wanted = [...new Map(pairs.map((p) => [`${p.from.toUpperCase()}${p.to.toUpperCase()}`, p])).values()]
    .filter((p) => p.from.toUpperCase() !== p.to.toUpperCase());

  const symbols = wanted.map((p) => FX_SYMBOL(p.from, p.to));
  let quotes = await getQuotes(symbols, refresh);

  const missing = wanted.filter((p) => quotes[FX_SYMBOL(p.from, p.to)]?.price == null);
  if (missing.length > 0) {
    const bridge = missing.flatMap((p) => [FX_SYMBOL(p.from, "USD"), FX_SYMBOL("USD", p.to)]);
    const bridgeQuotes = await getQuotes(bridge, refresh);
    quotes = { ...quotes, ...bridgeQuotes };
  }

  const rates: Record<string, number> = {};
  for (const p of wanted) {
    const direct = quotes[FX_SYMBOL(p.from, p.to)]?.price;
    if (direct != null) rates[`${p.from.toUpperCase()}${p.to.toUpperCase()}`] = direct;
  }
  // Triangulated legs, consumed by fxRate() in lib/portfolio-math.ts
  for (const q of Object.values(quotes)) {
    const fx = parseFxSymbol(q.symbol);
    if (fx && q.price != null) rates[`${fx.from}${fx.to}`] = q.price;
  }
  return rates;
}

export interface SearchResult {
  symbol: string;
  name: string | null;
  exchange: string | null;
  quoteType: string | null;
  currency: string | null;
}

/** Ticker autocomplete + validation for the transaction form. */
export async function searchTickers(query: string): Promise<SearchResult[]> {
  if (!query.trim()) return [];
  const res = await yf.search(query, { quotesCount: 8, newsCount: 0 });
  const quotes = Array.isArray(res.quotes) ? res.quotes : [];
  return quotes
    .filter((q) => q.symbol && q.quoteType && q.quoteType !== "NEWS")
    .slice(0, 8)
    .map((q) => ({
      symbol: q.symbol as string,
      name: (q.longname ?? q.shortname ?? null) as string | null,
      exchange: (q.exchange ?? null) as string | null,
      quoteType: (q.quoteType ?? null) as string | null,
      currency: null,
    }));
}

// Black–Scholes suggestion band: 30-day, two-sided 90% (z = 1.6449), vol from 1 year of daily closes.
// shortcut: fixed horizon/confidence — add request params when users want other bands.
const BAND_HORIZON_DAYS = 30;
const BAND_CONFIDENCE = 0.9;
const BAND_Z = 1.6449;
const BAND_TTL_MS = 10 * 60_000;

export interface PriceBandRecord {
  symbol: string;
  currency: string | null;
  spot: number;
  /** annualized volatility (252-day) used for the band */
  sigma: number;
  /** daily closes sampled */
  samples: number;
  horizonDays: number;
  confidence: number;
  floor: number;
  ceiling: number;
  at: number;
}

const bandCache = new Map<string, PriceBandRecord>();

/** Live spot + GBM (Black–Scholes) floor/ceiling over BAND_HORIZON_DAYS at BAND_CONFIDENCE. Throws on no history. */
export async function getPriceBand(symbol: string): Promise<PriceBandRecord> {
  const now = Date.now();
  const cached = bandCache.get(symbol);
  if (cached && now - cached.at < BAND_TTL_MS) return cached;

  const period1 = new Date(now - 365 * 24 * 60 * 60 * 1000);
  const chart = await yf.chart(symbol, { period1, period2: new Date(now), interval: "1d" });
  const closes = (chart.quotes ?? [])
    .map((q) => q.adjclose ?? q.close)
    .filter((c): c is number => typeof c === "number" && c > 0);
  if (closes.length < 30) throw new Error(`Not enough price history for ${symbol} (${closes.length} days).`);

  const sigma = annualizedVol(closes);
  if (sigma == null) throw new Error(`Could not compute volatility for ${symbol}.`);

  const quote = (await getQuotes([symbol]))[symbol];
  const spot = quote?.price ?? closes[closes.length - 1];
  const { floor, ceiling } = priceBand(spot, sigma, BAND_HORIZON_DAYS, BAND_Z);

  const record: PriceBandRecord = {
    symbol,
    currency: quote?.currency ?? null,
    spot,
    sigma,
    samples: closes.length,
    horizonDays: BAND_HORIZON_DAYS,
    confidence: BAND_CONFIDENCE,
    floor,
    ceiling,
    at: now,
  };
  bandCache.set(symbol, record);
  return record;
}
