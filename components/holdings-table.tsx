"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  Archive, ArrowDown, ArrowUp, ChevronDown, ChevronRight, Columns3, FolderOpen, Loader2, Minus, Pencil, Plus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { refreshPortfolio } from "@/lib/hooks";
import { fmtDate, fmtMoney, fmtNumber, fmtPct, fmtSignedMoney, pnlClass } from "@/lib/format";
import { round2 } from "@/lib/portfolio-math";
import type { PortfolioResponse, PositionRow } from "@/lib/types";

export interface HoldingsActions {
  onBuy: (positionId: string, ticker: string) => void;
  onSell: (positionId: string, ticker: string, lotId?: string) => void;
}

// ---- customizable columns -------------------------------------------------
// "actions" is pinned last and always visible; everything else is hideable/reorderable.

type ColumnId =
  | "asset" | "group" | "account" | "broker" | "netQty" | "buyingCost" | "avgCost"
  | "fees" | "spot" | "marketValue" | "pnl" | "weight" | "signal";
type CellId = ColumnId | "actions";

interface ColumnDef {
  id: ColumnId;
  label: string;
  right?: boolean;
}

const COLUMNS: ColumnDef[] = [
  { id: "asset", label: "Asset / Ticker" },
  { id: "group", label: "Group" },
  { id: "account", label: "Account" },
  { id: "broker", label: "Broker" },
  { id: "netQty", label: "Net Qty", right: true },
  { id: "buyingCost", label: "Buying Cost", right: true },
  { id: "avgCost", label: "Avg Cost", right: true },
  { id: "fees", label: "Fees", right: true },
  { id: "spot", label: "Spot", right: true },
  { id: "marketValue", label: "Market Value", right: true },
  { id: "pnl", label: "Unrealized P&L", right: true },
  { id: "weight", label: "Weight", right: true },
  { id: "signal", label: "Signal / Target" },
];

const COL_DEF = new Map(COLUMNS.map((c) => [c.id, c]));
const DEFAULT_ORDER: ColumnId[] = COLUMNS.map((c) => c.id);
const STORAGE_KEY = "holdings.columns.v1";
const COLS_EVENT = `${STORAGE_KEY}:changed`;

interface ColState {
  order: ColumnId[];
  hidden: Set<ColumnId>;
}

const DEFAULT_COLS: ColState = { order: [...DEFAULT_ORDER], hidden: new Set() };

function parseCols(raw: string | null): ColState {
  let saved: { order?: string[]; hidden?: string[] } = {};
  try {
    saved = JSON.parse(raw ?? "{}");
  } catch {
    // corrupted storage → defaults
  }
  const known = new Set<string>(DEFAULT_ORDER);
  const order = (saved.order ?? []).filter((id): id is ColumnId => known.has(id));
  for (const id of DEFAULT_ORDER) if (!order.includes(id)) order.push(id);
  const hidden = new Set((saved.hidden ?? []).filter((id): id is ColumnId => known.has(id)));
  return { order, hidden };
}

// Cached snapshot — useSyncExternalStore requires a stable reference between calls.
let rawCache: string | null | undefined;
let colsCache: ColState;
function readCols(): ColState {
  let raw: string | null = null;
  try {
    raw = typeof window === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
  } catch {
    // storage blocked → defaults
  }
  if (raw !== rawCache) {
    rawCache = raw;
    colsCache = parseCols(raw);
  }
  return colsCache;
}

function subscribeCols(onChange: () => void): () => void {
  window.addEventListener(COLS_EVENT, onChange);
  window.addEventListener("storage", onChange); // edits from other tabs
  return () => {
    window.removeEventListener(COLS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function writeCols(next: ColState): void {
  const raw = JSON.stringify({ order: next.order, hidden: [...next.hidden] });
  rawCache = raw;
  colsCache = next;
  try {
    localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // storage unavailable (private mode) — prefs stay in memory for this session
  }
  window.dispatchEvent(new Event(COLS_EVENT));
}

const serverCols = (): ColState => DEFAULT_COLS;

const signalVariant: Record<PositionRow["targetSignal"], "default" | "destructive" | "outline"> = {
  NEAR_BUY: "default",
  AT_BUY: "default",
  NEAR_SELL: "destructive",
  AT_SELL: "destructive",
  NONE: "outline",
};

/** Rows are one position each (ticker + broker + account). This flattens them to one row per ticker. */
function mergeByTicker(rows: PositionRow[], totalValue: number): PositionRow[] {
  const map = new Map<string, PositionRow>();
  for (const row of rows) {
    const existing = map.get(row.ticker);
    if (!existing) {
      map.set(row.ticker, { ...row, lots: [...row.lots] });
      continue;
    }
    existing.lots.push(...row.lots);
    existing.netQty += row.netQty;
    existing.buyingCostNative += row.buyingCostNative;
    existing.buyingCostThb += row.buyingCostThb;
    existing.feesNative += row.feesNative;
    existing.costBasisPref += row.costBasisPref;
    existing.costBasisNative += row.costBasisNative;
    existing.marketValuePref += row.marketValuePref;
    existing.realizedPnlPref += row.realizedPnlPref;
    existing.todayGainPref += row.todayGainPref;
    existing.brokerName = existing.brokerName === row.brokerName ? existing.brokerName : "Multiple";
    existing.accountType = existing.accountType === row.accountType ? existing.accountType : "Multiple";
    existing.group = existing.group === row.group ? existing.group : "Multiple";
    existing.unrealizedPnlPref = existing.marketValuePref - existing.costBasisPref;
    existing.unrealizedPct = existing.costBasisPref > 0 ? existing.unrealizedPnlPref / existing.costBasisPref : 0;
    existing.avgCostPref = existing.netQty > 0 ? existing.costBasisPref / existing.netQty : 0;
    existing.avgCostNative = existing.netQty > 0 ? existing.costBasisNative / existing.netQty : 0;
    if (existing.positionStance !== row.positionStance) existing.positionStance = "HOLD";
    if (existing.targetSignal === "NONE" && row.targetSignal !== "NONE") existing.targetSignal = row.targetSignal;
  }
  const merged = [...map.values()];
  for (const row of merged) row.weight = totalValue > 0 ? row.marketValuePref / totalValue : 0;
  return merged;
}

async function patchJson(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `Request failed (${res.status})`);
}

export function HoldingsTable({ portfolio, actions }: { portfolio: PortfolioResponse; actions: HoldingsActions }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showClosed, setShowClosed] = useState(false);
  const [groupByTicker, setGroupByTicker] = useState(false);
  const [query, setQuery] = useState("");
  const [broker, setBroker] = useState("all");
  const [account, setAccount] = useState("all");
  const [group, setGroup] = useState("all");
  const [stance, setStance] = useState("all");
  const [editing, setEditing] = useState<PositionRow | null>(null);
  const [colsOpen, setColsOpen] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Column prefs are an external store (localStorage) — SSR snapshots to defaults.
  const cols = useSyncExternalStore(subscribeCols, readCols, serverCols);
  const updateCols = (fn: (c: ColState) => ColState) => writeCols(fn(cols));

  const pref = portfolio.preferredCurrency;
  const visibleCols: CellId[] = [...cols.order.filter((id) => !cols.hidden.has(id)), "actions"];
  const colSpan = visibleCols.length;

  const toggleCol = (id: ColumnId) =>
    updateCols((c) => {
      const hidden = new Set(c.hidden);
      if (hidden.has(id)) hidden.delete(id);
      else hidden.add(id);
      return { ...c, hidden };
    });
  const moveCol = (id: ColumnId, dir: -1 | 1) =>
    updateCols((c) => {
      const order = [...c.order];
      const i = order.indexOf(id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= order.length) return c;
      [order[i], order[j]] = [order[j], order[i]];
      return { ...c, order };
    });
  const resetCols = () => updateCols(() => ({ order: [...DEFAULT_ORDER], hidden: new Set() }));

  const filtered = useMemo(() => {
    let rows = portfolio.positions;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      rows = rows.filter((p) => p.ticker.toLowerCase().includes(q) || p.name.toLowerCase().includes(q));
    }
    if (broker !== "all") rows = rows.filter((p) => p.brokerName === broker);
    if (account !== "all") rows = rows.filter((p) => p.accountType === account);
    if (group === "__ungrouped__") rows = rows.filter((p) => !p.group);
    else if (group !== "all") rows = rows.filter((p) => p.group === group);
    if (stance !== "all") rows = rows.filter((p) => p.positionStance === stance);
    return rows;
  }, [portfolio.positions, query, broker, account, group, stance]);

  const rows = useMemo(
    () => (groupByTicker ? mergeByTicker(filtered, portfolio.totals.marketValuePref) : filtered),
    [groupByTicker, filtered, portfolio.totals.marketValuePref]
  );

  const brokers = [...new Set(portfolio.positions.map((p) => p.brokerName))].sort();
  const accounts = [...new Set(portfolio.positions.map((p) => p.accountType))].sort();
  const groups = [...new Set(portfolio.positions.map((p) => p.group).filter((g): g is string => !!g))].sort();

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const archive = async (row: PositionRow) => {
    if (!window.confirm(`Archive ${row.ticker} (${row.brokerName} · ${row.accountType})?\nIts transactions move to the Archived tab and it drops out of active totals.`)) return;
    setBusy(true);
    try {
      await patchJson(`/api/positions/${row.id}`, { isArchived: true });
      toast.success(`${row.ticker} archived`);
      refreshPortfolio();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to archive");
    } finally {
      setBusy(false);
    }
  };

  const cell = (id: CellId, row: PositionRow, isOpen: boolean): React.ReactNode => {
    switch (id) {
      case "asset":
        return (
          <TableCell key={id}>
            <div className="flex items-center gap-1.5">
              {isOpen ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
              <div>
                <div className="flex items-center gap-1.5 font-medium">
                  {row.ticker}
                  <Badge variant="outline" className="text-[10px]">{row.positionStance}</Badge>
                </div>
                <div className="max-w-[180px] truncate text-xs text-muted-foreground">{row.name}</div>
              </div>
            </div>
          </TableCell>
        );
      case "group":
        return (
          <TableCell key={id} className="text-sm">
            {row.group ?? <span className="text-muted-foreground">—</span>}
          </TableCell>
        );
      case "account":
        return <TableCell key={id} className="text-sm">{row.accountType || "—"}</TableCell>;
      case "broker":
        return <TableCell key={id} className="text-sm">{row.brokerName || "—"}</TableCell>;
      case "netQty":
        return <TableCell key={id} className="text-right tabular-nums">{fmtNumber(row.netQty, 6)}</TableCell>;
      case "buyingCost":
        return (
          <TableCell key={id} className="text-right" title="Original price paid for units still held (fees excluded)">
            <div className="tabular-nums">{fmtMoney(row.buyingCostNative, row.buyingCurrency)}</div>
            <div className="text-xs tabular-nums text-muted-foreground">{fmtMoney(row.buyingCostThb, "THB")}</div>
          </TableCell>
        );
      case "avgCost":
        return (
          <TableCell key={id} className="text-right">
            <div className="tabular-nums">{fmtMoney(row.avgCostPref, pref)}</div>
            <div className="text-xs text-muted-foreground">{fmtMoney(row.avgCostNative, row.buyingCurrency)}</div>
          </TableCell>
        );
      case "fees":
        return (
          <TableCell key={id} className="text-right tabular-nums" title="Fees still embedded in open lots (pro-rata by remaining qty)">
            {fmtMoney(row.feesNative, row.buyingCurrency)}
          </TableCell>
        );
      case "spot": {
        const change = row.spot.changePercent;
        return (
          <TableCell key={id} className="text-right">
            <div className="tabular-nums">{fmtMoney(row.spot.price, row.spot.currency ?? pref)}</div>
            <div className={`text-xs tabular-nums ${change != null && change < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"}`}>
              {change != null ? `${change > 0 ? "+" : ""}${change.toFixed(2)}%` : "—"}
              {row.spot.stale && <span className="ml-1 text-amber-500" title="Showing last cached price">•</span>}
            </div>
          </TableCell>
        );
      }
      case "marketValue":
        return <TableCell key={id} className="text-right tabular-nums">{fmtMoney(row.marketValuePref, pref)}</TableCell>;
      case "pnl":
        return (
          <TableCell key={id} className={`text-right tabular-nums ${pnlClass(row.unrealizedPnlPref)}`}>
            <div>{fmtSignedMoney(row.unrealizedPnlPref, pref)}</div>
            <div className="text-xs">{fmtPct(row.unrealizedPct)}</div>
          </TableCell>
        );
      case "weight":
        return <TableCell key={id} className="text-right tabular-nums text-muted-foreground">{fmtPct(row.weight, 1)}</TableCell>;
      case "signal": {
        const signalLabel = row.targetSignal === "NONE" ? "—" : row.targetSignal.replace("NEAR_", "Near ").replace("AT_", "At ");
        return (
          <TableCell key={id}>
            <div className="flex flex-col gap-1">
              <Badge variant={signalVariant[row.targetSignal]} className={row.targetSignal === "NONE" ? "text-muted-foreground" : "w-fit"}>
                {signalLabel}
              </Badge>
              {(row.targetBuyPrice != null || row.targetSellPrice != null) && (
                <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                  {row.targetBuyPrice != null ? `Buy ${fmtMoney(row.targetBuyPrice, row.buyingCurrency, 2)}` : ""}
                  {row.targetBuyPrice != null && row.targetSellPrice != null ? " · " : ""}
                  {row.targetSellPrice != null ? `Sell ${fmtMoney(row.targetSellPrice, row.buyingCurrency, 2)}` : ""}
                </span>
              )}
            </div>
          </TableCell>
        );
      }
      case "actions":
        return (
          <TableCell key={id} className="text-right">
            <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Quick Buy" onClick={() => actions.onBuy(row.id, row.ticker)}>
                <Plus className="size-4" />
              </Button>
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Quick Sell" onClick={() => actions.onSell(row.id, row.ticker)}>
                <Minus className="size-4" />
              </Button>
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Edit position" onClick={() => setEditing(row)}>
                <Pencil className="size-4" />
              </Button>
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Archive position" disabled={busy} onClick={() => archive(row)}>
                <Archive className="size-4" />
              </Button>
            </div>
          </TableCell>
        );
    }
  };

  if (portfolio.positions.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        No active holdings yet. Add your first transaction to get started.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input placeholder="Filter ticker or name…" value={query} onChange={(e) => setQuery(e.target.value)} className="h-8 w-52" />
        <Select value={group} onValueChange={setGroup}>
          <SelectTrigger className="h-8 w-36"><SelectValue placeholder="Group" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All groups</SelectItem>
            <SelectItem value="__ungrouped__">Ungrouped</SelectItem>
            {groups.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={broker} onValueChange={setBroker}>
          <SelectTrigger className="h-8 w-40"><SelectValue placeholder="Broker" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All brokers</SelectItem>
            {brokers.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={account} onValueChange={setAccount}>
          <SelectTrigger className="h-8 w-40"><SelectValue placeholder="Account" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All accounts</SelectItem>
            {accounts.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={stance} onValueChange={setStance}>
          <SelectTrigger className="h-8 w-36"><SelectValue placeholder="Stance" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All stances</SelectItem>
            {["BUY", "HOLD", "SELL", "WATCH"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button size="sm" variant={groupByTicker ? "default" : "outline"} className="h-8" onClick={() => setGroupByTicker((v) => !v)}>
          {groupByTicker ? "Grouped: Ticker only" : "Grouped: Ticker + Broker + Account"}
        </Button>
        <Button size="sm" variant="outline" className="h-8" onClick={() => setShowClosed((v) => !v)}>
          {showClosed ? "Hide closed lots" : "Show closed lots"}
        </Button>
        <Button size="sm" variant="outline" className="h-8" onClick={() => setGroupsOpen(true)}>
          <FolderOpen className="mr-1 size-3.5" /> Groups
        </Button>
        <Button size="sm" variant="outline" className="h-8" onClick={() => setColsOpen(true)}>
          <Columns3 className="mr-1 size-3.5" /> Columns
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {visibleCols.map((id) => {
                const def = id === "actions" ? { label: "Actions", right: true } : COL_DEF.get(id)!;
                return (
                  <TableHead key={id} className={`${id === "asset" ? "min-w-[190px]" : ""} ${def.right ? "text-right" : ""}`}>
                    {def.label}
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={colSpan} className="h-24 text-center text-muted-foreground">No holdings match these filters.</TableCell>
              </TableRow>
            )}
            {rows.map((row) => {
              const key = groupByTicker ? row.ticker : row.id;
              const isOpen = expanded.has(key);
              const lots = row.lots.filter((l) => showClosed || l.status === "OPEN");
              return [
                <TableRow key={row.id} data-state={isOpen ? "selected" : undefined} className="cursor-pointer" onClick={() => toggle(key)}>
                  {visibleCols.map((id) => cell(id, row, isOpen))}
                </TableRow>,
                isOpen && lots.length > 0 ? (
                  <TableRow key={`${row.id}-lots`} className="bg-muted/40 hover:bg-muted/40">
                    <TableCell colSpan={colSpan} className="p-0">
                      <div className="w-full overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="text-xs text-muted-foreground">
                              <th className="px-4 py-2 pl-11 text-left font-medium">Date</th>
                              <th className="px-3 py-2 text-right font-medium">Original Qty</th>
                              <th className="px-3 py-2 text-right font-medium">Remaining</th>
                              <th className="px-3 py-2 text-right font-medium">Buy Cost / Unit</th>
                              <th className="px-3 py-2 text-right font-medium">Fees</th>
                              <th className="px-3 py-2 text-right font-medium">Live Spot</th>
                              <th className="px-3 py-2 text-right font-medium">Lot Market Value</th>
                              <th className="px-3 py-2 text-right font-medium">Lot Unrealized P&L</th>
                              <th className="px-3 py-2 text-right font-medium">Realized P&L</th>
                              <th className="px-3 py-2 text-left font-medium">Status</th>
                              <th className="px-4 py-2 text-right font-medium">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {lots.map((lot) => (
                              <tr key={lot.id} className="border-t border-border/60">
                                <td className="px-4 py-1.5 pl-11">{fmtDate(lot.date)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{fmtNumber(lot.originalQty, 8)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{fmtNumber(lot.remainingQty, 8)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">
                                  <div>{fmtMoney(lot.effectiveUnitCost, lot.currency)}</div>
                                  <div className="text-xs text-muted-foreground">{fmtMoney(lot.effectiveUnitCostPref, pref)}</div>
                                </td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{fmtMoney(lot.fees, lot.currency)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{fmtMoney(row.spot.price, row.spot.currency ?? pref)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{fmtMoney(lot.remainingQty * (row.spot.pricePref ?? 0), pref)}</td>
                                <td className={`px-3 py-1.5 text-right tabular-nums ${pnlClass(lot.unrealizedPnlPref)}`}>
                                  {fmtSignedMoney(lot.unrealizedPnlPref, pref)} ({fmtPct(lot.unrealizedPct)})
                                </td>
                                <td className={`px-3 py-1.5 text-right tabular-nums ${pnlClass(lot.realizedPnlPref)}`}>
                                  {lot.realizedPnlPref !== 0 ? fmtSignedMoney(lot.realizedPnlPref, pref) : "—"}
                                </td>
                                <td className="px-3 py-1.5">
                                  <Badge variant={lot.status === "OPEN" ? "secondary" : "outline"}>{lot.status}</Badge>
                                </td>
                                <td className="px-4 py-1.5 text-right">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-6 px-2 text-xs"
                                    disabled={lot.remainingQty <= 0}
                                    onClick={() => actions.onSell(row.id, row.ticker, lot.id)}
                                  >
                                    Sell Lot
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : isOpen && (
                  <TableRow key={`${row.id}-empty`} className="bg-muted/40 hover:bg-muted/40">
                    <TableCell colSpan={colSpan} className="py-3 pl-11 text-xs text-muted-foreground">
                      {showClosed ? "No lots." : "No open lots — enable “Show closed lots” to view finished ones."}
                    </TableCell>
                  </TableRow>
                ),
              ];
            })}
          </TableBody>
        </Table>
      </div>

      <StanceDialog key={editing?.id ?? "none"} position={editing} groups={groups} onClose={() => setEditing(null)} />
      <GroupsDialog open={groupsOpen} onOpenChange={setGroupsOpen} positions={portfolio.positions} />
      <ColumnsDialog open={colsOpen} onOpenChange={setColsOpen} cols={cols} onToggle={toggleCol} onMove={moveCol} onReset={resetCols} />
    </div>
  );
}

function ColumnsDialog({
  open,
  onOpenChange,
  cols,
  onToggle,
  onMove,
  onReset,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  cols: ColState;
  onToggle: (id: ColumnId) => void;
  onMove: (id: ColumnId, dir: -1 | 1) => void;
  onReset: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Columns</DialogTitle>
        </DialogHeader>
        <div className="space-y-1 py-1">
          {cols.order.map((id, i) => {
            const isHidden = cols.hidden.has(id);
            return (
              <div key={id} className={`flex items-center gap-2 rounded-md border px-2 py-1.5 ${isHidden ? "opacity-50" : ""}`}>
                <Checkbox checked={!isHidden} onCheckedChange={() => onToggle(id)} />
                <span className="flex-1 text-sm">{COL_DEF.get(id)?.label}</span>
                <Button size="sm" variant="ghost" className="h-6 w-6 p-0" disabled={i === 0} aria-label={`Move ${COL_DEF.get(id)?.label} up`} onClick={() => onMove(id, -1)}>
                  <ArrowUp className="size-3.5" />
                </Button>
                <Button size="sm" variant="ghost" className="h-6 w-6 p-0" disabled={i === cols.order.length - 1} aria-label={`Move ${COL_DEF.get(id)?.label} down`} onClick={() => onMove(id, 1)}>
                  <ArrowDown className="size-3.5" />
                </Button>
              </div>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">Actions column stays pinned last. Choices are saved in this browser.</p>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onReset}>Reset</Button>
          <Button size="sm" onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GroupsDialog({
  open,
  onOpenChange,
  positions,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  positions: PositionRow[];
}) {
  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of positions) if (p.group) counts.set(p.group, (counts.get(p.group) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [positions]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const rename = async (from: string) => {
    const to = (drafts[from] ?? from).trim();
    if (!to || to === from) return;
    setBusy(true);
    try {
      await patchJson("/api/groups", { from, to });
      toast.success(`Renamed “${from}” → “${to}”`);
      setDrafts((d) => {
        const next = { ...d };
        delete next[from];
        return next;
      });
      refreshPortfolio();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to rename group");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Manage Groups</DialogTitle>
        </DialogHeader>
        {groups.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No groups yet. Assign one from a position’s Edit dialog or the transaction form.
          </p>
        ) : (
          <div className="space-y-2 py-1">
            {groups.map(([name, count]) => {
              const draft = drafts[name] ?? name;
              return (
                <div key={name} className="flex items-center gap-2">
                  <Input
                    className="h-8"
                    value={draft}
                    aria-label={`New name for ${name}`}
                    onChange={(e) => setDrafts((d) => ({ ...d, [name]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") rename(name);
                    }}
                  />
                  <span className="w-14 shrink-0 text-xs tabular-nums text-muted-foreground">{count} pos</span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8"
                    disabled={busy || !draft.trim() || draft.trim() === name}
                    onClick={() => rename(name)}
                  >
                    Rename
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        <p className="text-xs text-muted-foreground">Renaming updates every position in the group. Groups are created by assigning a name to a position.</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function StanceDialog({
  position,
  groups,
  onClose,
}: {
  position: PositionRow | null;
  groups: string[];
  onClose: () => void;
}) {
  const [stance, setStance] = useState(position?.positionStance ?? "HOLD");
  const [group, setGroup] = useState(position?.group ?? "");
  const [targetBuy, setTargetBuy] = useState(position?.targetBuyPrice != null ? String(position.targetBuyPrice) : "");
  const [targetSell, setTargetSell] = useState(position?.targetSellPrice != null ? String(position.targetSellPrice) : "");
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState<null | "bs" | "fib">(null);

  const suggestBand = async () => {
    if (!position) return;
    setSuggesting("bs");
    try {
      const res = await fetch(`/api/market/band?symbol=${encodeURIComponent(position.ticker)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Failed to compute price band.");
      setTargetBuy(String(round2(data.floor)));
      setTargetSell(String(round2(data.ceiling)));
      toast.success(`Black–Scholes band: ${data.horizonDays}-day ${Math.round(data.confidence * 100)}% range`, {
        description: `Floor ${fmtMoney(data.floor, data.currency ?? position.buyingCurrency)} · Ceiling ${fmtMoney(data.ceiling, data.currency ?? position.buyingCurrency)} · σ ${(data.sigma * 100).toFixed(1)}%/yr`,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not compute the band");
    } finally {
      setSuggesting(null);
    }
  };

  const suggestFib = async () => {
    if (!position) return;
    setSuggesting("fib");
    try {
      const res = await fetch(`/api/market/fib?symbol=${encodeURIComponent(position.ticker)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Failed to compute Fibonacci levels.");
      setTargetBuy(String(round2(data.floor)));
      setTargetSell(String(round2(data.ceiling)));
      const cur = data.currency ?? position.buyingCurrency;
      toast.success(`Fibonacci ${data.windowDays}-day swing`, {
        description: `Floor ${fmtMoney(data.floor, cur)} (61.8% retrace) · Ceiling ${fmtMoney(data.ceiling, cur)} (1.618 ext) · swing ${fmtMoney(data.swingLow, cur)}–${fmtMoney(data.swingHigh, cur)}`,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not compute Fibonacci levels");
    } finally {
      setSuggesting(null);
    }
  };

  const save = async () => {
    if (!position) return;
    setBusy(true);
    try {
      await patchJson(`/api/positions/${position.id}`, {
        positionStance: stance,
        group: group.trim() || null,
        targetBuyPrice: targetBuy ? Number(targetBuy) : null,
        targetSellPrice: targetSell ? Number(targetSell) : null,
      });
      toast.success("Position updated");
      refreshPortfolio();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={position !== null} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit Position — {position?.ticker}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Stance</Label>
              <Select value={stance} onValueChange={setStance}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["BUY", "HOLD", "SELL", "WATCH"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="dlg-group">Group</Label>
              <Input id="dlg-group" list="dlg-group-list" value={group} onChange={(e) => setGroup(e.target.value)} placeholder="e.g. Long-term" />
              <datalist id="dlg-group-list">
                {groups.map((g) => <option key={g} value={g} />)}
              </datalist>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="dlg-tb">Target Buy Price</Label>
              <Input id="dlg-tb" type="number" step="any" value={targetBuy} onChange={(e) => setTargetBuy(e.target.value)} placeholder="optional" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="dlg-ts">Target Sell Price</Label>
              <Input id="dlg-ts" type="number" step="any" value={targetSell} onChange={(e) => setTargetSell(e.target.value)} placeholder="optional" />
            </div>
          </div>
          <div className="grid gap-2">
            <Button
              variant="outline"
              className="w-full"
              disabled={suggesting !== null}
              onClick={suggestBand}
              title="GBM band from the Black–Scholes model: 30 days, 90% confidence, volatility from 1 year of daily prices. Fills floor → Target Buy, ceiling → Target Sell."
            >
              {suggesting === "bs" && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Suggest Floor / Ceiling (Black–Scholes)
            </Button>
            <Button
              variant="outline"
              className="w-full"
              disabled={suggesting !== null}
              onClick={suggestFib}
              title="Fibonacci levels of the last 180-day swing: floor = 61.8% retracement (buy zone), ceiling = 1.618 extension (half-year upside target). Fills floor → Target Buy, ceiling → Target Sell."
            >
              {suggesting === "fib" && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Suggest Floor / Ceiling (Fibonacci · 6M)
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
