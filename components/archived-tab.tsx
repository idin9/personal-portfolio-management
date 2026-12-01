"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { refreshPortfolio, useTransactions } from "@/lib/hooks";
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber } from "@/lib/format";
import type { ArchivedPositionRow } from "@/lib/types";

async function call(url: string, method: "PATCH" | "DELETE", body?: unknown): Promise<void> {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `Request failed (${res.status})`);
}

export function ArchivedTab({ archivedPositions }: { archivedPositions: ArchivedPositionRow[] }) {
  const { data } = useTransactions(true);
  const transactions = data?.transactions ?? [];
  const [pending, setPending] = useState<{ kind: "position" | "transaction"; id: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const restore = async (kind: "position" | "transaction", id: string, label: string) => {
    setBusy(true);
    try {
      await call(`/api/${kind === "position" ? "positions" : "transactions"}/${id}`, "PATCH", { isArchived: false });
      toast.success(`${label} restored`);
      refreshPortfolio();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to restore");
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await call(`/api/${pending.kind === "position" ? "positions" : "transactions"}/${pending.id}`, "DELETE");
      toast.success(`${pending.label} permanently deleted`);
      setPending(null);
      refreshPortfolio();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to delete");
    } finally {
      setBusy(false);
    }
  };

  const empty = archivedPositions.length === 0 && transactions.length === 0;
  if (empty) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        Nothing archived. Archived records stay out of active totals but can be restored here at any time.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {archivedPositions.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-medium">Archived positions</h3>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="px-3 py-2 text-left font-medium">Ticker</th>
                  <th className="px-3 py-2 text-left font-medium">Name</th>
                  <th className="px-3 py-2 text-left font-medium">Broker / Account</th>
                  <th className="px-3 py-2 text-left font-medium">Archived at</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {archivedPositions.map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="px-3 py-2 font-medium">{p.ticker}</td>
                    <td className="max-w-[240px] truncate px-3 py-2">{p.name}</td>
                    <td className="px-3 py-2">{p.brokerName} · {p.accountType}</td>
                    <td className="px-3 py-2 text-muted-foreground">{p.archivedAt ? fmtDateTime(p.archivedAt) : "—"}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => restore("position", p.id, p.ticker)}>
                          <RotateCcw className="size-3.5" /> Restore
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-destructive hover:text-destructive"
                          disabled={busy}
                          onClick={() => setPending({ kind: "position", id: p.id, label: `${p.ticker} position` })}
                        >
                          <Trash2 className="size-3.5" /> Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">Restoring a position also restores its transactions.</p>
        </section>
      )}

      {transactions.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-medium">Archived transactions</h3>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th className="px-3 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-left font-medium">Type</th>
                  <th className="px-3 py-2 text-left font-medium">Ticker</th>
                  <th className="px-3 py-2 text-right font-medium">Qty</th>
                  <th className="px-3 py-2 text-right font-medium">Price</th>
                  <th className="px-3 py-2 text-left font-medium">Archived at</th>
                  <th className="px-3 py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => (
                  <tr key={tx.id} className="border-t">
                    <td className="px-3 py-2">{fmtDate(tx.date)}</td>
                    <td className="px-3 py-2"><Badge variant="outline">{tx.type}</Badge></td>
                    <td className="px-3 py-2 font-medium">{tx.ticker}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtNumber(tx.amount, 8)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(tx.pricePerUnit, tx.buyingCurrency)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{tx.archivedAt ? fmtDateTime(tx.archivedAt) : "—"}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => restore("transaction", tx.id, `${tx.type} ${tx.ticker}`)}>
                          <RotateCcw className="size-3.5" /> Restore
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-destructive hover:text-destructive"
                          disabled={busy}
                          onClick={() => setPending({ kind: "transaction", id: tx.id, label: `${tx.type} ${tx.ticker}` })}
                        >
                          <Trash2 className="size-3.5" /> Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <Dialog open={pending !== null} onOpenChange={(v) => { if (!v) setPending(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Permanently delete {pending?.label}?</DialogTitle>
            <DialogDescription>
              This cannot be undone. The record and its lot allocations are removed from the database permanently.
              Archive exists exactly for this — only continue if you are sure.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>Cancel</Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} Delete permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
