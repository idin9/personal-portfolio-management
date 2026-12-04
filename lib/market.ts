import YahooFinance from "yahoo-finance2";
import { annualizedVol, fibonacciSwing, priceBand } from "./portfolio-math";

const yf = new YahooFinance({ suppressNotices: ["yahooSurvey"] as never });

// --- Yahoo call gate ---------------------------------------------------------
// Yahoo answers HTTP 429 when calls arrive in bursts, or when we keep retrying
// while it is limiting us. Every Yahoo request therefore goes through one
// serialized gate: at least YAHOO_GAP_MS apart, and after a failure no calls at
// all until an exponentially growing cooldown expires — callers serve their
// own cache meanwhile instead of hammering the API.
// shortcut: gap/cooldown are conservative guesses; Yahoo publishes no limits.
const YAHOO_GAP_MS = 1_000;
const YAHOO_BACKOFF_BASE_MS = 60_000;
const YAHOO_BACKOFF_MAX_MS = 10 * 60_000;

export interface YahooGate {
  /** Run one Yahoo request, respecting the gap and the rate-limit cooldown. */
  call<T>(fn: () => Promise<T>): Promise<T>;
}

export function createYahooGate(
  opts: {
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    gapMs?: number;
    backoffBaseMs?: number;
    backoffMaxMs?: number;
  } = {}
): YahooGate {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const gapMs = opts.gapMs ?? YAHOO_GAP_MS;
  const baseMs = opts.backoffBaseMs ?? YAHOO_BACKOFF_BASE_MS;
  const maxMs = opts.backoffMaxMs ?? YAHOO_BACKOFF_MAX_MS;

  let chain: Promise<unknown> = Promise.resolve();
  let lastCallAt = Number.NEGATIVE_INFINITY;
  let pausedUntil = 0;
  let backoffMs = 0;

  return {
    call<T>(fn: () => Promise<T>): Promise<T> {
      const run = chain.then(async () => {
        if (now() < pausedUntil) {
          throw new Error(`Yahoo is rate-limiting requests — try again in ${Math.ceil((pausedUntil - now()) / 1000)}s.`);
        }
        const wait = lastCallAt + gapMs - now();
        if (wait > 0) await sleep(wait);
        lastCallAt = now();
        try {
          const out = await fn();
          pausedUntil = 0;
          backoffMs = 0;
          return out;
        } catch (err) {
          backoffMs = backoffMs ? Math.min(backoffMs * 2, maxMs) : baseMs;
          pausedUntil = now() + backoffMs;
          throw err;
        }
      });
      chain = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    },
  };
}

const yahoo = createYahooGate();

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
      const results = await yahoo.call(() => yf.quote(missing));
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
  const res = await yahoo.call(() => yf.search(query, { quotesCount: 8, newsCount: 0 }));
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

// Fibonacci half-year swing: floor = 61.8% retrace, ceiling = 1.618 extension of the last 180 days.
// shortcut: fixed window and ratios — add request params when users want other grids.
const FIB_WINDOW_DAYS = 180;
const FIB_MIN_SAMPLES = 20;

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

export interface FibBandRecord {
  symbol: string;
  currency: string | null;
  spot: number;
  swingHigh: number;
  swingLow: number;
  windowDays: number;
  /** daily bars inside the window */
  samples: number;
  floor: number;
  ceiling: number;
  at: number;
}

const bandCache = new Map<string, PriceBandRecord>();
const fibCache = new Map<string, FibBandRecord>();

interface DailyCandle {
  date: Date;
  close: number;
  high: number | null;
  low: number | null;
}

const candlesCache = new Map<string, { candles: DailyCandle[]; at: number }>();

/** One year of daily bars per symbol, cached10 min — shared by the BS band and Fibonacci swing. */
async function getDailyCandles(symbol: string): Promise<DailyCandle[]> {
  const now = Date.now();
  const hit = candlesCache.get(symbol);
  if (hit && now - hit.at < BAND_TTL_MS) return hit.candles;

  const period1 = new Date(now - 365 * 24 * 60 * 60 * 1000);
  const chart = await yahoo.call(() => yf.chart(symbol, { period1, period2: new Date(now), interval: "1d" }));
  const candles = (chart.quotes ?? [])
    .map((q) => ({
      date: new Date(q.date),
      close: q.adjclose ?? q.close,
      high: typeof q.high === "number" ? q.high : null,
      low: typeof q.low === "number" ? q.low : null,
    }))
    .filter((c): c is DailyCandle => typeof c.close === "number" && c.close > 0);
  candlesCache.set(symbol, { candles, at: now });
  return candles;
}

/** Live spot + GBM (Black–Scholes) floor/ceiling over BAND_HORIZON_DAYS at BAND_CONFIDENCE. Throws on no history. */
export async function getPriceBand(symbol: string): Promise<PriceBandRecord> {
  const now = Date.now();
  const cached = bandCache.get(symbol);
  if (cached && now - cached.at < BAND_TTL_MS) return cached;

  const closes = (await getDailyCandles(symbol)).map((c) => c.close);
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

/** Fibonacci floor/ceiling from the last FIB_WINDOW_DAYS days' swing (61.8% retrace /1.618 extension). */
export async function getFibBand(symbol: string): Promise<FibBandRecord> {
  const now = Date.now();
  const cached = fibCache.get(symbol);
  if (cached && now - cached.at < BAND_TTL_MS) return cached;

  const since = new Date(now - FIB_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const window = (await getDailyCandles(symbol)).filter((c) => c.date >= since);
  if (window.length < FIB_MIN_SAMPLES) {
    throw new Error(`Not enough price history for ${symbol} in the last ${FIB_WINDOW_DAYS} days (${window.length} days).`);
  }

  const swingHigh = Math.max(...window.map((c) => c.high ?? c.close));
  const swingLow = Math.min(...window.map((c) => c.low ?? c.close));
  const { floor, ceiling } = fibonacciSwing(swingHigh, swingLow);

  const quote = (await getQuotes([symbol]))[symbol];
  const spot = quote?.price ?? window[window.length - 1].close;

  const record: FibBandRecord = {
    symbol,
    currency: quote?.currency ?? null,
    spot,
    swingHigh,
    swingLow,
    windowDays: FIB_WINDOW_DAYS,
    samples: window.length,
    floor,
    ceiling,
    at: now,
  };
  fibCache.set(symbol, record);
  return record;
}
