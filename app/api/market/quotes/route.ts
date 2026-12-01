import { NextRequest } from "next/server";
import { getQuotes } from "@/lib/market";


export async function GET(req: NextRequest) {
  const symbols = (req.nextUrl.searchParams.get("symbols") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const refresh = req.nextUrl.searchParams.get("refresh") === "1";
  const quotes = await getQuotes(symbols, refresh);
  return Response.json({ quotes, updatedAt: new Date().toISOString() });
}
