"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Archive, Loader2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { refreshPortfolio, useTransactions } from "@/lib/hooks";
import { fmtDate, fmtMoney, fmtNumber, fmtSignedMoney, pnlClass } from "@/lib/format";
import type { TransactionRow } from "@/lib/types";

async function patchJson(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `Request failed (${res.status})`);
}

export function TransactionsTab({ preferredCurrency }: { preferredCurrency: string }) {
  const { data, isLoading } = useTransactions(false);
  const [editing, setEditing] = useState<TransactionRow | null>(null);
  const [busy, setBusy] = useState(false);
  const transactions = data?.transactions ?? [];

  const archive = async (tx: TransactionRow) => {
    const warning =
      tx.type === "SELL"
        ? `Archive SELL of ${fmtNumber(tx.amount, 6)} ${tx.ticker}?\n\nThe sold units will be restored to their original BUY lot(s) and the asset's Average Cost will be recalculated.`
        : `Archive ${tx.type} of ${fmtNumber(tx.amount, 6)} ${tx.ticker}?\n\nIt leaves active totals until restored.`;
    if (!window.confirm(warning)) return;
    setBusy(true);
    try {
      await patchJson(`/api/transactions/${tx.id}`, { isArchived: true });
      toast.success("Transaction archived");
      refreshPortfolio();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to archive");
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading ledger…</p>;
  if (transactions.length === 0)
    return <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">No active transactions.</div>;

  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Date</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Ticker</TableHead>
            <TableHead>Broker / Account</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="text-right">Price</TableHead>
            <TableHead className="text-right">Fees</TableHead>
            <TableHead className="text-right">Remaining</TableHead>
            <TableHead className="text-right">Realized P&L</TableHead>
            <TableHead>Notes</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {transactions.map((tx) => (
            <TableRow key={tx.id}>
              <TableCell className="whitespace-nowrap text-sm">{fmtDate(tx.date)}</TableCell>
              <TableCell>
                <Badge variant={tx.type === "BUY" ? "default" : "secondary"}>{tx.type}</Badge>
              </TableCell>
              <TableCell>
                <div className="font-medium">{tx.ticker}</div>
                <div className="max-w-[140px] truncate text-xs text-muted-foreground">{tx.assetName}</div>
              </TableCell>
              <TableCell className="text-sm">
                <div>{tx.brokerName}</div>
                <div className="text-xs text-muted-foreground">{tx.accountType}</div>
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums">{fmtNumber(tx.amount, 8)}</TableCell>
              <TableCell className="text-right text-sm tabular-nums">
                {fmtMoney(tx.pricePerUnit, tx.buyingCurrency)}
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums text-muted-foreground">
                {tx.fees ? fmtMoney(tx.fees, tx.buyingCurrency) : "—"}
              </TableCell>
              <TableCell className="text-right text-sm tabular-nums">
                {tx.type === "BUY" ? fmtNumber(tx.remainingQty, 8) : "—"}
              </TableCell>
              <TableCell className={`text-right text-sm tabular-nums ${pnlClass(tx.realizedPnlPref)}`}>
                {tx.type === "SELL" ? fmtSignedMoney(tx.realizedPnlPref, preferredCurrency) : "—"}
              </TableCell>
              <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground" title={tx.notes ?? ""}>
                {tx.notes ?? "—"}
                {tx.lotsUsed.length > 0 && (
                  <span className="ml-1 underline decoration-dotted" title={tx.lotsUsed.map((l) => `${fmtDate(l.buyLotDate)}: ${fmtNumber(l.quantity, 8)} @ ${l.buyPricePerUnit}`).join("\n")}>
                    [{tx.lotsUsed.length} lot{tx.lotsUsed.length === 1 ? "" : "s"}]
                  </span>
                )}
              </TableCell>
              <TableCell className="text-right">
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Edit" onClick={() => setEditing(tx)}>
                    <Pencil className="size-4" />
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0" title="Archive" disabled={busy} onClick={() => archive(tx)}>
                    <Archive className="size-4" />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <EditTransactionDialog key={editing?.id ?? "none"} tx={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function EditTransactionDialog({ tx, onClose }: { tx: TransactionRow | null; onClose: () => void }) {
  const [date, setDate] = useState(() => (tx ? new Date(tx.date).toISOString().slice(0, 16) : ""));
  const [amount, setAmount] = useState(tx ? String(tx.amount) : "");
  const [price, setPrice] = useState(tx ? String(tx.pricePerUnit) : "");
  const [fees, setFees] = useState(tx ? String(tx.fees) : "");
  const [notes, setNotes] = useState(tx?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!tx) return;
    setBusy(true);
    setError(null);
    try {
      await patchJson(`/api/transactions/${tx.id}`, {
        date: new Date(date).toISOString(),
        amount: Number(amount),
        pricePerUnit: Number(price),
        fees: Number(fees) || 0,
        notes: notes.trim() || null,
      });
      toast.success("Transaction updated");
      refreshPortfolio();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={tx !== null} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Edit {tx?.type} — {tx?.ticker}
          </DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="e-date">Date</Label>
              <Input id="e-date" type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="e-amount">Quantity</Label>
              <Input id="e-amount" type="number" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="e-price">Price / Unit ({tx?.buyingCurrency})</Label>
              <Input id="e-price" type="number" step="any" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="e-fees">Fees</Label>
              <Input id="e-fees" type="number" step="any" value={fees} onChange={(e) => setFees(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="e-notes">Decision Notes</Label>
            <Textarea id="e-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <p className="text-xs text-muted-foreground">
            Quantity of a SELL with lot allocations cannot be changed — archive it and create a new SELL instead.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
