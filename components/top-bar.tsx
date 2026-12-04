"use client";

import { useRef } from "react";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import { Download, Loader2, LogOut, Moon, Plus, RefreshCw, Sun, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useApiMutation, useSettings } from "@/lib/hooks";
import { COMMON_CURRENCIES, fmtTime } from "@/lib/format";
import { logout } from "@/app/login/actions";

export function TopBar({
  onAdd,
  onRefresh,
  refreshing,
  lastUpdated,
}: {
  onAdd: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  lastUpdated?: string;
}) {
  const { data: settings } = useSettings();
  const putSettings = useApiMutation<{ preferredCurrency: string }>("/api/settings", "PUT");
  const importCsv = useApiMutation<{ csv: string }>("/api/import", "POST");
  const { theme, setTheme } = useTheme();
  const fileRef = useRef<HTMLInputElement>(null);

  const importFile = async (file: File) => {
    const csv = await file.text();
    try {
      const res = (await importCsv.mutateAsync({ csv })) as { created?: number; errors?: string[] };
      toast.success(`Imported ${res.created ?? 0} transaction(s)`);
      (res.errors ?? []).forEach((e) => toast.warning(e));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Import failed");
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/75">
      <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center gap-3 px-4 py-2.5">
        <div className="flex items-baseline gap-2">
          <h1 className="text-base font-semibold tracking-tight">Portfolio Manager</h1>
          <span className="hidden text-xs text-muted-foreground sm:inline">lot-level · multi-currency</span>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {lastUpdated && (
              <span className="tabular-nums" title={lastUpdated}>
                Last updated: {fmtTime(lastUpdated)}
              </span>
            )}
            <Button size="sm" variant="outline" className="h-7 px-2" onClick={onRefresh} disabled={refreshing} title="Refresh prices now">
              {refreshing ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              Refresh
            </Button>
          </div>

          <Select
            value={settings?.preferredCurrency ?? "USD"}
            onValueChange={(v) =>
              putSettings.mutateAsync({ preferredCurrency: v })
                .then(() => toast.success(`Values shown in ${v}`))
                .catch((e) => toast.error(e instanceof Error ? e.message : "Failed to save currency"))
            }
          >
            <SelectTrigger className="h-7 w-24 text-xs" title="Preferred currency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COMMON_CURRENCIES.map((c) => (
                <SelectItem key={c} value={c}>{c}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button size="sm" variant="outline" className="h-7 px-2" asChild>
            <a href="/api/export" title="Export all transactions as CSV">
              <Download className="size-3.5" /> Export
            </a>
          </Button>

          <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => fileRef.current?.click()} disabled={importCsv.isPending} title="Import transactions from CSV">
            {importCsv.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />} Import
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importFile(f);
              e.target.value = "";
            }}
          />

          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            title="Toggle theme"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            <Sun className="size-3.5 dark:hidden" />
            <Moon className="size-3.5 hidden dark:block" />
          </Button>

          <Button size="sm" className="h-7 px-2.5" onClick={onAdd}>
            <Plus className="size-3.5" /> Add Transaction
          </Button>

          {settings?.authEnabled && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0"
              title="Sign out"
              onClick={() => void logout()}
            >
              <LogOut className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
