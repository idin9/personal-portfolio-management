import { NextRequest } from "next/server";
import { getPortfolio } from "@/lib/portfolio";


export async function GET(req: NextRequest) {
  const refresh = req.nextUrl.searchParams.get("refresh") === "1";
  const data = await getPortfolio(refresh);
  return Response.json(data);
}
