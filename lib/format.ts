const LOCALE = "en-US";

export function fmtMoney(value: number | null | undefined, currency: string, decimals = 2): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function fmtSignedMoney(value: number | null | undefined, currency: string, decimals = 2): string {
  if (value == null || Number.isNaN(value)) return "—";
  const abs = new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Math.abs(value));
  return value < 0 ? `-${abs}` : `+${abs}`;
}

export function fmtNumber(value: number | null | undefined, decimals = 4): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat(LOCALE, {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function fmtPct(fraction: number | null | undefined, decimals = 2): string {
  if (fraction == null || Number.isNaN(fraction)) return "—";
  const pct = fraction * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(decimals)}%`;
}

export function fmtPctFromPercent(pct: number | null | undefined, decimals = 2): string {
  if (pct == null || Number.isNaN(pct)) return "—";
  return `${pct > 0 ? "+" : ""}${pct.toFixed(decimals)}%`;
}

export function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(LOCALE, { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(LOCALE, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString(LOCALE, { hour12: false });
}

export function pnlClass(value: number): string {
  if (value > 0) return "text-emerald-600 dark:text-emerald-400";
  if (value < 0) return "text-red-600 dark:text-red-400";
  return "text-muted-foreground";
}

export const COMMON_CURRENCIES = ["USD", "THB", "EUR", "GBP", "JPY", "SGD", "HKD", "AUD", "CAD", "CHF", "CNY", "INR", "KRW", "TWD", "MYR"];
