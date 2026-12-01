"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtMoney, fmtPct, fmtSignedMoney, pnlClass } from "@/lib/format";
import type { PortfolioResponse } from "@/lib/types";

export function KpiCards({ data }: { data: PortfolioResponse }) {
  const { totals } = data;
  const pref = data.preferredCurrency;

  const cards = [
    {
      title: "Total Portfolio Value",
      value: fmtMoney(totals.marketValuePref, pref),
      sub: `${data.positions.length} active position${data.positions.length === 1 ? "" : "s"}`,
      cls: "",
    },
    {
      title: "Invested Cost Basis",
      value: fmtMoney(totals.costBasisPref, pref),
      sub: "Open lots only",
      cls: "",
    },
    {
      title: "Unrealized P&L",
      value: fmtSignedMoney(totals.unrealizedPnlPref, pref),
      sub: fmtPct(totals.unrealizedPct),
      cls: pnlClass(totals.unrealizedPnlPref),
    },
    {
      title: "Realized P&L",
      value: fmtSignedMoney(totals.realizedPnlPref, pref),
      sub: "Closed sells (active records)",
      cls: pnlClass(totals.realizedPnlPref),
    },
    {
      title: "Today's Gain / Loss",
      value: fmtSignedMoney(totals.todayGainPref, pref),
      sub: fmtPct(totals.todayGainPct),
      cls: pnlClass(totals.todayGainPref),
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {cards.map((c) => (
        <Card key={c.title} className="py-3">
          <CardHeader className="px-3">
            <CardTitle className="text-xs font-medium text-muted-foreground">{c.title}</CardTitle>
          </CardHeader>
          <CardContent className="px-3">
            <div className={`text-xl font-semibold tabular-nums ${c.cls}`}>{c.value}</div>
            <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">{c.sub}</div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
