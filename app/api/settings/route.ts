import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { loadSettings } from "@/lib/portfolio";


export async function GET() {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  const settings = await loadSettings(user.id);
  return Response.json(settings);
}

export async function PUT(req: NextRequest) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "Invalid JSON body." }, { status: 400 });

  const data: { preferredCurrency?: string; refreshIntervalMs?: number } = {};
  if (typeof body.preferredCurrency === "string") {
    const code = body.preferredCurrency.toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) return Response.json({ error: "preferredCurrency must be a 3-letter ISO code." }, { status: 400 });
    data.preferredCurrency = code;
  }
  if (body.refreshIntervalMs !== undefined) {
    const ms = Number(body.refreshIntervalMs);
    if (!Number.isFinite(ms) || ms < 5000) return Response.json({ error: "refreshIntervalMs must be >= 5000." }, { status: 400 });
    data.refreshIntervalMs = Math.round(ms);
  }

  const settings = await loadSettings(user.id);
  const updated = await prisma.userSettings.update({ where: { id: settings.id }, data });
  return Response.json(updated);
}
