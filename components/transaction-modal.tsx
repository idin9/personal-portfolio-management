"use client";

import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApiMutation } from "@/lib/hooks";
import { COMMON_CURRENCIES, fmtDate, fmtNumber, fmtSignedMoney, pnlClass } from "@/lib/format";
import { assetAverageCost, pickLots, round8, validateAllocations, type LotStrategy } from "@/lib/portfolio-math";
import type { LotRow, PortfolioResponse, PositionRow } from "@/lib/types";

export interface TransactionModalState {
  open: boolean;
  type: "BUY" | "SELL";
  ticker?: string;
  positionId?: string;
  lotId?: string;
}

interface FormState {
  date: string;
  ticker: string;
  name: string;
  assetClass: string;
  group: string;
  brokerName: string;
  accountType: string;
  buyingCurrency: string;
  amount: string;
  pricePerUnit: string;
  fees: string;
  notes: string;
  positionStance: string;
  targetBuyPrice: string;
  targetSellPrice: string;
}

const emptyForm = (now: string, currency: string): FormState => ({
  date: now,
  ticker: "",
  name: "",
  assetClass: "",
  group: "",
  brokerName: "",
  accountType: "",
  buyingCurrency: currency,
  amount: "",
  pricePerUnit: "",
  fees: "0",
  notes: "",
  positionStance: "HOLD",
  targetBuyPrice: "",
  targetSellPrice: "",
});

const toLocalInput = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

interface Suggestion {
  symbol: string;
  name: string | null;
}

function initialState(
  state: TransactionModalState,
  targetPosition: PositionRow | undefined,
  lots: LotRow[],
  preferredCurrency: string
): { form: FormState; allocations: Record<string, string> } {
  const form = emptyForm(toLocalInput(new Date()), targetPosition?.buyingCurrency ?? preferredCurrency);
  if (targetPosition) {
    form.ticker = targetPosition.ticker;
    form.name = targetPosition.name;
    form.assetClass = targetPosition.assetClass ?? "";
    form.group = targetPosition.group ?? "";
    form.brokerName = targetPosition.brokerName;
    form.accountType = targetPosition.accountType;
    form.positionStance = targetPosition.positionStance;
    form.targetBuyPrice = targetPosition.targetBuyPrice != null ? String(targetPosition.targetBuyPrice) : "";
    form.targetSellPrice = targetPosition.targetSellPrice != null ? String(targetPosition.targetSellPrice) : "";
  } else if (state.ticker) {
    form.ticker = state.ticker;
  }

  if (state.type !== "SELL") return { form, allocations: {} };

  // Prefill the sell price with the live spot so projected realized P&L is meaningful immediately.
  if (targetPosition?.spot.price != null) form.pricePerUnit = String(targetPosition.spot.price);

  const preset = state.lotId ? lots.find((l) => l.id === state.lotId) : null;
  if (preset) {
    form.amount = String(preset.remainingQty);
    return { form, allocations: { [preset.id]: String(preset.remainingQty) } };
  }
  if (lots.length > 0) {
    form.amount = String(round8(lots.reduce((sum, l) => sum + l.remainingQty, 0)));
    return { form, allocations: Object.fromEntries(lots.map((l) => [l.id, String(l.remainingQty)])) };
  }
  return { form, allocations: {} };
}

export function TransactionModal({
  state,
  portfolio,
  onOpenChange,
}: {
  state: TransactionModalState;
  portfolio: PortfolioResponse;
  onOpenChange: (open: boolean) => void;
}) {
  const pref = portfolio.preferredCurrency;
  // Resolve the position + lots this modal edits, then seed the form once (the modal is mounted only while open).
  const targetPosition = useMemo(() => {
    if (state.positionId) return portfolio.positions.find((p) => p.id === state.positionId);
    if (state.ticker) {
      if (state.lotId) {
        const withLot = portfolio.positions.find((p) => p.lots.some((l) => l.id === state.lotId));
        if (withLot) return withLot;
      }
      return portfolio.positions.find((p) => p.ticker === state.ticker);
    }
    return undefined;
  }, [portfolio.positions, state.positionId, state.ticker, state.lotId]);

  const lotsForSell: LotRow[] = useMemo(
    () => (targetPosition ? targetPosition.lots.filter((l) => l.remainingQty > 0) : []),
    [targetPosition]
  );

  const [{ form, allocations }, setFormState] = useState(() => initialState(state, targetPosition, lotsForSell, pref));
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const create = useApiMutation<Record<string, unknown>>("/api/transactions", "POST");

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setFormState((s) => ({ ...s, form: { ...s.form, [key]: value } }));

  const brokers = [...new Set(portfolio?.positions.map((p) => p.brokerName) ?? [])];
  const accounts = [...new Set(portfolio?.positions.map((p) => p.accountType) ?? [])];
  const groups = [...new Set(portfolio?.positions.map((p) => p.group).filter((g): g is string => !!g))];

  const openLots = targetPosition?.lots.filter((l) => l.remainingQty > 0) ?? [];
  const lotById = (id: string) => openLots.find((l) => l.id === id);

  const allocationList = Object.entries(allocations)
    .map(([id, qty]) => ({ buyLotId: id, quantity: Number(qty) || 0 }))
    .filter((a) => a.quantity > 0);

  const sellPrice = Number(form.pricePerUnit) || 0;
  const projectedRealized = allocationList.reduce((sum, a) => {
    const lot = lotById(a.buyLotId);
    if (!lot) return sum;
    const share = Number(form.amount) > 0 ? a.quantity / Number(form.amount) : 0;
    const fees = (Number(form.fees) || 0) * share;
    return sum + (sellPrice - lot.effectiveUnitCost) * a.quantity - fees;
  }, 0);

  const allocationError =
    state.type === "SELL" && allocationList.length >= 0
      ? validateAllocations(Number(form.amount) || 0, allocationList, openLots)
      : null;
  const allocationSum = allocationList.reduce((s, a) => s + a.quantity, 0);

  const applyStrategy = (strategy: LotStrategy) => {
    const qty = Number(form.amount) || 0;
    const picked = pickLots(openLots, qty, strategy, sellPrice);
    setFormState((s) => ({ ...s, allocations: Object.fromEntries(picked.map((p) => [p.buyLotId, String(p.quantity)])) }));
  };

  const runSearch = (query: string) => {
    if (debounce.current) clearTimeout(debounce.current);
    if (query.trim().length < 1) {
      setSuggestions([]);
      return;
    }
    setSearching(true);
    debounce.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/market/search?q=${encodeURIComponent(query)}`);
        const data = await res.json();
        setSuggestions(data.results ?? []);
      } catch {
        setSuggestions([]);
      } finally {
        setSearching(false);
      }
    }, 300);
  };

  const pickSuggestion = async (s: Suggestion) => {
    set("ticker", s.symbol);
    set("name", s.name ?? s.symbol);
    setSuggestions([]);
    try {
      const res = await fetch(`/api/market/quotes?symbols=${encodeURIComponent(s.symbol)}`);
      const data = await res.json();
      const currency = data.quotes?.[s.symbol]?.currency;
      if (currency) set("buyingCurrency", currency);
    } catch {
      // keep the manual currency
    }
  };

  const submit = async () => {
    setError(null);
    const payload: Record<string, unknown> = {
      type: state.type,
      date: new Date(form.date).toISOString(),
      ticker: form.ticker.trim().toUpperCase(),
      name: form.name.trim() || form.ticker.trim().toUpperCase(),
      assetClass: form.assetClass.trim() || null,
      group: form.group.trim() || null,
      brokerName: form.brokerName.trim(),
      accountType: form.accountType.trim(),
      buyingCurrency: form.buyingCurrency,
      amount: Number(form.amount),
      pricePerUnit: Number(form.pricePerUnit),
      fees: Number(form.fees) || 0,
      notes: form.notes.trim() || null,
      positionStance: form.positionStance,
      targetBuyPrice: form.targetBuyPrice ? Number(form.targetBuyPrice) : null,
      targetSellPrice: form.targetSellPrice ? Number(form.targetSellPrice) : null,
    };
    if (state.type === "SELL") {
      payload.allocations = allocationList;
      const problem = validateAllocations(Number(form.amount) || 0, allocationList, openLots);
      if (problem) {
        setError(problem);
        return;
      }
    }
    try {
      await create.mutateAsync(payload);
      toast.success(`${state.type} transaction saved`, { description: `${payload.ticker} · ${payload.amount} @ ${payload.pricePerUnit}` });
      onOpenChange(false);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Failed to save.";
      setError(message);
      toast.error(message);
    }
  };

  const avgCost = assetAverageCost(openLots);

  return (
    <Dialog open={state.open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {state.type === "BUY" ? "Add Buy Transaction" : "Add Sell Transaction"}
            <Badge variant={state.type === "BUY" ? "default" : "secondary"}>{state.type}</Badge>
            {targetPosition && (
              <span className="text-sm font-normal text-muted-foreground">
                {targetPosition.ticker} · {targetPosition.brokerName} · {targetPosition.accountType}
              </span>
            )}
          </DialogTitle>
          <DialogDescription>
            {state.type === "BUY"
              ? "Record a new lot. Fees are folded into the lot's effective unit cost."
              : "Sell from specific lots — allocations determine realized P&L and average cost."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="ticker">Asset Ticker</Label>
            <div className="relative">
              <Input
                id="ticker"
                value={form.ticker}
                placeholder="AAPL, GOOG, BTC-USD, PTT.BK…"
                onChange={(e) => {
                  set("ticker", e.target.value.toUpperCase());
                  runSearch(e.target.value);
                }}
                autoComplete="off"
              />
              {suggestions.length > 0 && (
                <ul className="absolute z-50 mt-1 w-full overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md">
                  {suggestions.map((s) => (
                    <li key={s.symbol}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-accent"
                        onClick={() => pickSuggestion(s)}
                      >
                        <span className="font-medium">{s.symbol}</span>
                        <span className="truncate pl-3 text-muted-foreground">{s.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {searching && <Loader2 className="absolute right-2 top-2.5 size-4 animate-spin text-muted-foreground" />}
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="name">Asset Name</Label>
            <Input id="name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Filled from ticker search" />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="grid gap-2">
              <Label htmlFor="date">Date</Label>
              <Input id="date" type="datetime-local" value={form.date} onChange={(e) => set("date", e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="amount">Quantity</Label>
              <Input id="amount" type="number" step="any" min="0" value={form.amount} onChange={(e) => set("amount", e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="price">Price / Unit</Label>
              <Input id="price" type="number" step="any" min="0" value={form.pricePerUnit} onChange={(e) => set("pricePerUnit", e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="fees">Fees</Label>
              <Input id="fees" type="number" step="any" min="0" value={form.fees} onChange={(e) => set("fees", e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label>Buying Currency</Label>
              <Select value={form.buyingCurrency} onValueChange={(v) => set("buyingCurrency", v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[...new Set([...COMMON_CURRENCIES, form.buyingCurrency])].map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="broker">Broker</Label>
              <Input id="broker" list="broker-list" value={form.brokerName} onChange={(e) => set("brokerName", e.target.value)} placeholder="Interactive Brokers" />
              <datalist id="broker-list">
                {brokers.map((b) => <option key={b} value={b} />)}
              </datalist>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="account">Account Type</Label>
              <Input id="account" list="account-list" value={form.accountType} onChange={(e) => set("accountType", e.target.value)} placeholder="Taxable" />
              <datalist id="account-list">
                {accounts.map((a) => <option key={a} value={a} />)}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="grid gap-2">
              <Label>Position Stance</Label>
              <Select value={form.positionStance} onValueChange={(v) => set("positionStance", v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["BUY", "HOLD", "SELL", "WATCH"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="tbp">Target Buy Price</Label>
              <Input id="tbp" type="number" step="any" value={form.targetBuyPrice} onChange={(e) => set("targetBuyPrice", e.target.value)} placeholder="optional" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="tsp">Target Sell Price</Label>
              <Input id="tsp" type="number" step="any" value={form.targetSellPrice} onChange={(e) => set("targetSellPrice", e.target.value)} placeholder="optional" />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="assetClass">Asset Class</Label>
              <Input id="assetClass" list="class-list" value={form.assetClass} onChange={(e) => set("assetClass", e.target.value)} placeholder="Stock / ETF / Crypto" />
              <datalist id="class-list">
                {["Stock", "ETF", "Crypto", "Bond", "Fund", "Cash"].map((c) => <option key={c} value={c} />)}
              </datalist>
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="group">Group</Label>
            <Input id="group" list="group-list" value={form.group} onChange={(e) => set("group", e.target.value)} placeholder="Optional — e.g. Long-term, Thai stocks…" />
            <datalist id="group-list">
              {groups.map((g) => <option key={g} value={g} />)}
            </datalist>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="notes">Decision Notes</Label>
            <Textarea id="notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Investment thesis, catalyst, invalidation…" rows={2} />
          </div>

          {state.type === "SELL" && (
            <div className="rounded-lg border">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
                <div className="text-sm font-medium">
                  Lot Allocation Picker
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    avg cost {fmtNumber(avgCost, 2)} · {openLots.length} open lot{openLots.length === 1 ? "" : "s"}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button type="button" size="sm" variant="outline" onClick={() => applyStrategy("FIFO")}>FIFO</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => applyStrategy("LIFO")}>LIFO</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => applyStrategy("LOWEST_COST")}>Lowest Cost</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => applyStrategy("HIGHEST_GAIN")}>Highest Gain</Button>
                </div>
              </div>
              <div className="max-h-56 overflow-y-auto">
                {openLots.length === 0 && (
                  <p className="px-3 py-4 text-sm text-muted-foreground">No open lots to sell from. Add a BUY transaction first.</p>
                )}
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-1.5 text-left font-medium">Date</th>
                      <th className="px-3 py-1.5 text-right font-medium">Buy Cost</th>
                      <th className="px-3 py-1.5 text-right font-medium">Remaining</th>
                      <th className="px-3 py-1.5 text-right font-medium">Allocate</th>
                      <th className="px-3 py-1.5 text-right font-medium">Projected Realized</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openLots.map((lot) => {
                      const qty = Number(allocations[lot.id] ?? 0) || 0;
                      const share = Number(form.amount) > 0 ? qty / Number(form.amount) : 0;
                      const realized = (sellPrice - lot.effectiveUnitCost) * qty - (Number(form.fees) || 0) * share;
                      return (
                        <tr key={lot.id} className="border-t">
                          <td className="px-3 py-1.5">{fmtDate(lot.date)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{fmtNumber(lot.effectiveUnitCost, 2)} {lot.currency}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{fmtNumber(lot.remainingQty, 8)}</td>
                          <td className="px-3 py-1.5 text-right">
                            <Input
                              type="number"
                              step="any"
                              min={0}
                              max={lot.remainingQty}
                              className="h-7 w-28 text-right"
                              value={allocations[lot.id] ?? ""}
                              onChange={(e) => setFormState((st) => ({ ...st, allocations: { ...st.allocations, [lot.id]: e.target.value } }))}
                            />
                          </td>
                          <td className={`px-3 py-1.5 text-right tabular-nums ${pnlClass(realized)}`}>
                            {qty > 0 ? fmtSignedMoney(realized, form.buyingCurrency) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between border-t px-3 py-2 text-sm">
                <span className="text-muted-foreground">
                  Allocated <span className="tabular-nums text-foreground">{fmtNumber(allocationSum, 8)}</span> /{" "}
                  <span className="tabular-nums text-foreground">{fmtNumber(Number(form.amount) || 0, 8)}</span>
                </span>
                <span className={pnlClass(projectedRealized)}>
                  Projected realized: {fmtSignedMoney(projectedRealized, form.buyingCurrency)}
                </span>
              </div>
              {allocationError && <p className="border-t bg-destructive/10 px-3 py-2 text-xs text-destructive">{allocationError}</p>}
            </div>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={create.isPending}>
            {create.isPending && <Loader2 className="size-4 animate-spin" />}
            Save {state.type}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
