import { NextRequest } from "next/server";
import { searchTickers } from "@/lib/market";


export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q") ?? "";
  try {
    const results = await searchTickers(q);
    return Response.json({ results });
  } catch {
    return Response.json({ results: [], error: "Search is temporarily unavailable." }, { status: 200 });
  }
}
