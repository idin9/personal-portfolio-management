import { NextRequest } from "next/server";
import { getFibBand } from "@/lib/market";

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol")?.trim();
  if (!symbol) return Response.json({ error: "symbol is required." }, { status: 400 });
  try {
    return Response.json(await getFibBand(symbol));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Failed to compute Fibonacci levels." }, { status: 502 });
  }
}
