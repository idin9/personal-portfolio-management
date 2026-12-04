"use client";

import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PortfolioResponse, TransactionRow } from "./types";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => null);
  // Session expired (or auth just switched on) → drop everything at the login page.
  if (res.status === 401 && typeof window !== "undefined") {
    // Full document navigation on purpose: a client-side push would keep the now-stale caches.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/login";
    throw new Error("Sign in required.");
  }
  if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
  return body as T;
}

export function usePortfolio(refetchIntervalMs: number | false = false) {
  return useQuery<PortfolioResponse>({
    queryKey: ["portfolio"],
    queryFn: () => api<PortfolioResponse>("/api/portfolio"),
    refetchInterval: refetchIntervalMs || false,
    staleTime: 5_000,
  });
}

export function useTransactions(archived: boolean) {
  return useQuery<{ transactions: TransactionRow[] }>({
    queryKey: ["transactions", archived],
    queryFn: () => api(`/api/transactions?archived=${archived ? 1 : 0}`),
  });
}

export function useSettings() {
  return useQuery<{ id: string; preferredCurrency: string; refreshIntervalMs: number; authEnabled?: boolean }>({
    queryKey: ["settings"],
    queryFn: () => api("/api/settings"),
  });
}

export function useRefreshPortfolio() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api("/api/portfolio?refresh=1"),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["portfolio"] }),
  });
}

/** Listen for the window event components dispatch after direct fetch() mutations. */
export function usePortfolioRefreshListener() {
  const qc = useQueryClient();
  useEffect(() => {
    const handler = () => {
      qc.invalidateQueries({ queryKey: ["portfolio"] });
      qc.invalidateQueries({ queryKey: ["transactions"] });
    };
    window.addEventListener("portfolio:refresh", handler);
    return () => window.removeEventListener("portfolio:refresh", handler);
  }, [qc]);
}

export function useApiMutation<TVars>(url: string, method: "POST" | "PATCH" | "PUT" | "DELETE") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars?: TVars) =>
      api(url, { method, body: vars === undefined ? undefined : JSON.stringify(vars) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["portfolio"] });
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
  });
}

/** Force-refetch the portfolio (used by components that mutate outside React Query). */
export function refreshPortfolio() {
  window.dispatchEvent(new Event("portfolio:refresh"));
}
