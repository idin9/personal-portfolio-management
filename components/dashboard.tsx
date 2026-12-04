"use client";

import { useState } from "react";
import { Loader2, TriangleAlert } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TopBar } from "@/components/top-bar";
import { KpiCards } from "@/components/kpi-cards";
import { AllocationCharts } from "@/components/allocation-charts";
import { HoldingsTable } from "@/components/holdings-table";
import { TransactionsTab } from "@/components/transactions-tab";
import { ArchivedTab } from "@/components/archived-tab";
import { TransactionModal, type TransactionModalState } from "@/components/transaction-modal";
import { usePortfolio, usePortfolioRefreshListener, useRefreshPortfolio, useSettings } from "@/lib/hooks";

export function Dashboard() {
  const { data: settings } = useSettings();
  const interval = settings?.refreshIntervalMs ?? 900_000;
  const portfolio = usePortfolio(interval);
  const refresh = useRefreshPortfolio();
  usePortfolioRefreshListener();

  const [tab, setTab] = useState("holdings");
  const [modal, setModal] = useState<TransactionModalState>({ open: false, type: "BUY" });

  const openModal = (next: TransactionModalState) => setModal(next);

  if (portfolio.isLoading && !portfolio.data) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        <Loader2 className="mr-2 size-5 animate-spin" /> Loading portfolio…
      </div>
    );
  }

  if (portfolio.isError && !portfolio.data) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="max-w-md rounded-lg border border-destructive/50 bg-destructive/10 p-6 text-sm">
          <div className="mb-2 flex items-center gap-2 font-medium text-destructive">
            <TriangleAlert className="size-4" /> Could not load the portfolio
          </div>
          <p className="text-muted-foreground">{portfolio.error instanceof Error ? portfolio.error.message : "Unknown error"}</p>
          <p className="mt-3 text-xs text-muted-foreground">
            Run <code className="rounded bg-background px-1">npm run db:push && npm run seed</code> if the database has not been created yet.
          </p>
          <button className="mt-4 rounded-md border px-3 py-1.5" onClick={() => portfolio.refetch()}>Retry</button>
        </div>
      </div>
    );
  }

  const data = portfolio.data!;

  return (
    <div className="flex min-h-screen flex-col">
      <TopBar
        lastUpdated={data.lastUpdated}
        refreshing={refresh.isPending}
        onRefresh={() => refresh.mutate()}
        onAdd={() => openModal({ open: true, type: "BUY" })}
      />

      <main className="mx-auto w-full max-w-[1600px] flex-1 space-y-4 px-4 py-4">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="holdings">Dashboard / Holdings</TabsTrigger>
            <TabsTrigger value="transactions">Transactions</TabsTrigger>
            <TabsTrigger value="archived">Archived</TabsTrigger>
          </TabsList>

          <TabsContent value="holdings" className="space-y-4">
            <KpiCards data={data} />
            <AllocationCharts positions={data.positions} preferredCurrency={data.preferredCurrency} />
            <HoldingsTable
              portfolio={data}
              actions={{
                onBuy: (positionId, ticker) => openModal({ open: true, type: "BUY", positionId, ticker }),
                onSell: (positionId, ticker, lotId) => openModal({ open: true, type: "SELL", positionId, ticker, lotId }),
              }}
            />
          </TabsContent>

          <TabsContent value="transactions">
            <TransactionsTab preferredCurrency={data.preferredCurrency} />
          </TabsContent>

          <TabsContent value="archived">
            <ArchivedTab archivedPositions={data.archivedPositions} />
          </TabsContent>
        </Tabs>
      </main>

      <footer className="border-t py-3 text-center text-xs text-muted-foreground">
        Prices via Yahoo Finance · auto-refresh every 15 min (press Refresh for live data) · lot-level (specific identification) accounting
      </footer>

      {modal.open && (
        <TransactionModal state={modal} portfolio={data} onOpenChange={(open) => setModal((m) => ({ ...m, open }))} />
      )}
    </div>
  );
}
