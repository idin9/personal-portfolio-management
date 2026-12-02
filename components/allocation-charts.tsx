"use client";

import { useMemo, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { fmtMoney, fmtPct, fmtSignedMoney, pnlClass } from "@/lib/format";
import type { PositionRow } from "@/lib/types";

type Dimension = "asset" | "group" | "account" | "broker" | "currency";

const DIMENSIONS: { id: Dimension; label: string }[] = [
  { id: "asset", label: "Asset" },
  { id: "group", label: "Group" },
  { id: "account", label: "Account" },
  { id: "broker", label: "Broker" },
  { id: "currency", label: "Currency" },
];

const fill = (i: number) => `var(--chart-${(i % 5) + 1})`;

function group(positions: PositionRow[], dim: Dimension) {
  const map = new Map<string, number>();
  for (const p of positions) {
    const key =
      dim === "asset" ? p.ticker
      : dim === "group" ? (p.group ?? "Ungrouped")
      : dim === "account" ? p.accountType
      : dim === "broker" ? p.brokerName
      : p.buyingCurrency;
    map.set(key, (map.get(key) ?? 0) + p.marketValuePref);
  }
  return [...map.entries()].map(([name, value]) => ({ name, value })).filter((d) => d.value > 0);
}

export function AllocationCharts({ positions, preferredCurrency }: { positions: PositionRow[]; preferredCurrency: string }) {
  const [dim, setDim] = useState<Dimension>("asset");
  const data = useMemo(() => group(positions, dim), [positions, dim]);
  const total = data.reduce((s, d) => s + d.value, 0);

  const sorted = useMemo(
    () => [...positions].sort((a, b) => b.todayGainPct - a.todayGainPct),
    [positions]
  );
  const gainers = sorted.filter((p) => p.todayGainPct >= 0).slice(0, 4);
  const losers = [...sorted].reverse().filter((p) => p.todayGainPct < 0).slice(0, 4);

  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Card className="lg:col-span-1 lg:self-start">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-sm font-medium">Allocation</CardTitle>
            <div className="flex gap-1">
              {DIMENSIONS.map((d) => (
                <Button
                  key={d.id}
                  size="sm"
                  variant={dim === d.id ? "default" : "ghost"}
                  className="h-6 px-2 text-xs"
                  onClick={() => setDim(d.id)}
                >
                  {d.label}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {data.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No active value to chart.</p>
          ) : (
            <>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={data} dataKey="value" nameKey="name" innerRadius={48} outerRadius={72} paddingAngle={1} stroke="none">
                      {data.map((_, i) => (
                        <Cell key={i} fill={fill(i)} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value, name) => [fmtMoney(Number(value ?? 0), preferredCurrency), String(name)]}
                      contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="mt-2 space-y-1 text-xs">
                {data.map((d, i) => (
                  <li key={d.name} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 truncate">
                      <span className="size-2.5 shrink-0 rounded-sm" style={{ background: fill(i) }} />
                      <span className="truncate">{d.name}</span>
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {fmtMoney(d.value, preferredCurrency)} · {total > 0 ? ((d.value / total) * 100).toFixed(1) : "0.0"}%
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">Top Gainers / Losers (today)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {positions.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Nothing to rank yet.</p>}
          {positions.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Gainers</p>
                <ul className="space-y-1.5">
                  {gainers.length === 0 && <li className="text-xs text-muted-foreground">—</li>}
                  {gainers.map((p) => (
                    <li key={p.id} className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-sm">
                      <span className="font-medium">{p.ticker}</span>
                      <span className="flex items-center gap-2 tabular-nums">
                        <span className="text-muted-foreground">{fmtMoney(p.marketValuePref, preferredCurrency)}</span>
                        <span className="text-emerald-600 dark:text-emerald-400">{fmtPct(p.todayGainPct)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Losers</p>
                <ul className="space-y-1.5">
                  {losers.length === 0 && <li className="text-xs text-muted-foreground">—</li>}
                  {losers.map((p) => (
                    <li key={p.id} className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-sm">
                      <span className="font-medium">{p.ticker}</span>
                      <span className="flex items-center gap-2 tabular-nums">
                        <span className="text-muted-foreground">{fmtMoney(p.marketValuePref, preferredCurrency)}</span>
                        <span className="text-red-600 dark:text-red-400">{fmtPct(p.todayGainPct)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <div className="border-t pt-3">
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Near target prices (±5%)
            </p>
            <ul className="flex flex-wrap gap-1.5">
              {positions.filter((p) => p.targetSignal !== "NONE").length === 0 && (
                <li className="text-xs text-muted-foreground">No asset is near a target right now.</li>
              )}
              {positions
                .filter((p) => p.targetSignal !== "NONE")
                .map((p) => (
                  <li key={p.id} className="flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs">
                    <span className="font-medium">{p.ticker}</span>
                    <span className={pnlClass(p.unrealizedPnlPref)}>
                      {p.targetSignal.includes("BUY") ? "near buy" : "near sell"}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      spot {fmtMoney(p.spot.price, p.spot.currency ?? preferredCurrency)}
                      {p.targetSignal.includes("BUY") && p.targetBuyPrice != null
                        ? ` / target ${fmtMoney(p.targetBuyPrice, p.buyingCurrency)}`
                        : ""}
                      {p.targetSignal.includes("SELL") && p.targetSellPrice != null
                        ? ` / target ${fmtMoney(p.targetSellPrice, p.buyingCurrency)}`
                        : ""}
                    </span>
                  </li>
                ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              Total realized to date: {fmtSignedMoney(
                positions.reduce((s, p) => s + p.realizedPnlPref, 0),
                preferredCurrency
              )}
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
