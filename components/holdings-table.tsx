"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Archive, ChevronDown, ChevronRight, Minus, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { refreshPortfolio } from "@/lib/hooks";
import { fmtDate, fmtMoney, fmtNumber, fmtPct, fmtSignedMoney, pnlClass } from "@/lib/format";
import type { PortfolioResponse, PositionRow } from "@/lib/types";

export interface HoldingsActions {
  onBuy: (positionId: string, ticker: string) => void;
  onSell: (positionId: string, ticker: string, lotId?: string) => void;
}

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
    existing.costBasisPref += row.costBasisPref;
    existing.costBasisNative += row.costBasisNative;
    existing.marketValuePref += row.marketValuePref;
    existing.realizedPnlPref += row.realizedPnlPref;
    existing.todayGainPref += row.todayGainPref;
    existing.brokerName = existing.brokerName === row.brokerName ? existing.brokerName : "Multiple";
    existing.accountType = existing.accountType === row.accountType ? existing.accountType : "Multiple";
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
  const [stance, setStance] = useState("all");
  const [editing, setEditing] = useState<PositionRow | null>(null);
  const [busy, setBusy] = useState(false);

  const pref = portfolio.preferredCurrency;

  const filtered = useMemo(() => {
    let rows = portfolio.positions;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      rows = rows.filter((p) => p.ticker.toLowerCase().includes(q) || p.name.toLowerCase().includes(q));
    }
    if (broker !== "all") rows = rows.filter((p) => p.brokerName === broker);
    if (account !== "all") rows = rows.filter((p) => p.accountType === account);
    if (stance !== "all") rows = rows.filter((p) => p.positionStance === stance);
    return rows;
  }, [portfolio.positions, query, broker, account, stance]);

  const rows = useMemo(
    () => (groupByTicker ? mergeByTicker(filtered, portfolio.totals.marketValuePref) : filtered),
    [groupByTicker, filtered, portfolio.totals.marketValuePref]
  );

  const brokers = [...new Set(portfolio.positions.map((p) => p.brokerName))].sort();
  const accounts = [...new Set(portfolio.positions.map((p) => p.accountType))].sort();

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
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="min-w-[190px]">Asset / Ticker</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Broker</TableHead>
              <TableHead className="text-right">Net Qty</TableHead>
              <TableHead className="text-right">Avg Cost</TableHead>
              <TableHead className="text-right">Spot</TableHead>
              <TableHead className="text-right">Market Value</TableHead>
              <TableHead className="text-right">Unrealized P&L</TableHead>
              <TableHead className="text-right">Weight</TableHead>
              <TableHead>Signal / Target</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={11} className="h-24 text-center text-muted-foreground">No holdings match these filters.</TableCell>
              </TableRow>
            )}
            {rows.map((row) => {
              const key = groupByTicker ? row.ticker : row.id;
              const isOpen = expanded.has(key);
              const lots = row.lots.filter((l) => showClosed || l.status === "OPEN");
              const signalLabel = row.targetSignal === "NONE" ? "—" : row.targetSignal.replace("NEAR_", "Near ").replace("AT_", "At ");
              const change = row.spot.changePercent;
              return [
                <TableRow key={row.id} data-state={isOpen ? "selected" : undefined} className="cursor-pointer" onClick={() => toggle(key)}>
                  <TableCell>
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
                  <TableCell className="text-sm">{row.accountType || "—"}</TableCell>
                  <TableCell className="text-sm">{row.brokerName || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNumber(row.netQty, 6)}</TableCell>
                  <TableCell className="text-right">
                    <div className="tabular-nums">{fmtMoney(row.avgCostPref, pref)}</div>
                    <div className="text-xs text-muted-foreground">{fmtMoney(row.avgCostNative, row.buyingCurrency)}</div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="tabular-nums">{fmtMoney(row.spot.price, row.spot.currency ?? pref)}</div>
                    <div className={`text-xs tabular-nums ${change != null && change < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                      {change != null ? `${change > 0 ? "+" : ""}${change.toFixed(2)}%` : "—"}
                      {row.spot.stale && <span className="ml-1 text-amber-500" title="Showing last cached price">•</span>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{fmtMoney(row.marketValuePref, pref)}</TableCell>
                  <TableCell className={`text-right tabular-nums ${pnlClass(row.unrealizedPnlPref)}`}>
                    <div>{fmtSignedMoney(row.unrealizedPnlPref, pref)}</div>
                    <div className="text-xs">{fmtPct(row.unrealizedPct)}</div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">{fmtPct(row.weight, 1)}</TableCell>
                  <TableCell>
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
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                      <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Quick Buy" onClick={() => actions.onBuy(row.id, row.ticker)}>
                        <Plus className="size-4" />
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Quick Sell" onClick={() => actions.onSell(row.id, row.ticker)}>
                        <Minus className="size-4" />
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Edit stance / targets" onClick={() => setEditing(row)}>
                        <Pencil className="size-4" />
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Archive position" disabled={busy} onClick={() => archive(row)}>
                        <Archive className="size-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>,
                isOpen && lots.length > 0 ? (
                  <TableRow key={`${row.id}-lots`} className="bg-muted/40 hover:bg-muted/40">
                    <TableCell colSpan={11} className="p-0">
                      <div className="w-full overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="text-xs text-muted-foreground">
                              <th className="px-4 py-2 pl-11 text-left font-medium">Date</th>
                              <th className="px-3 py-2 text-right font-medium">Original Qty</th>
                              <th className="px-3 py-2 text-right font-medium">Remaining</th>
                              <th className="px-3 py-2 text-right font-medium">Buy Cost / Unit</th>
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
                    <TableCell colSpan={11} className="py-3 pl-11 text-xs text-muted-foreground">
                      {showClosed ? "No lots." : "No open lots — enable “Show closed lots” to view finished ones."}
                    </TableCell>
                  </TableRow>
                ),
              ];
            })}
          </TableBody>
        </Table>
      </div>

      <StanceDialog key={editing?.id ?? "none"} position={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function StanceDialog({ position, onClose }: { position: PositionRow | null; onClose: () => void }) {
  const [stance, setStance] = useState(position?.positionStance ?? "HOLD");
  const [targetBuy, setTargetBuy] = useState(position?.targetBuyPrice != null ? String(position.targetBuyPrice) : "");
  const [targetSell, setTargetSell] = useState(position?.targetSellPrice != null ? String(position.targetSellPrice) : "");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!position) return;
    setBusy(true);
    try {
      await patchJson(`/api/positions/${position.id}`, {
        positionStance: stance,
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
          <DialogTitle>Position Stance — {position?.ticker}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label>Stance</Label>
            <Select value={stance} onValueChange={setStance}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {["BUY", "HOLD", "SELL", "WATCH"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
              </SelectContent>
            </Select>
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
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
