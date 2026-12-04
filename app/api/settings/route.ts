import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { loadSettings } from "@/lib/portfolio";


export async function GET() {
  const settings = await loadSettings();
  return Response.json({ ...settings, authEnabled: !!process.env.APP_PASSWORD });
}

export async function PUT(req: NextRequest) {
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

  await loadSettings();
  const settings = await prisma.userSettings.update({ where: { id: "default" }, data });
  return Response.json(settings);
}
