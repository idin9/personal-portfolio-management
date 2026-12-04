import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { getPortfolio } from "@/lib/portfolio";


export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  const refresh = req.nextUrl.searchParams.get("refresh") === "1";
  const data = await getPortfolio(user.id, refresh);
  return Response.json(data);
}
