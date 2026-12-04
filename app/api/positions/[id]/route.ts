import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";


const err = (message: string, status = 400) => Response.json({ error: message }, { status });

const STANCES = ["BUY", "HOLD", "SELL", "WATCH"];

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return err("Sign in required.", 401);
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return err("Invalid JSON body.");

  // Scoped by owner: someone else's id is simply "not found".
  const position = await prisma.assetPosition.findFirst({
    where: { id, userId: user.id },
    include: { transactions: true },
  });
  if (!position) return err("Position not found.", 404);

  const data: Record<string, unknown> = {};
  if (typeof body.positionStance === "string") {
    const stance = body.positionStance.toUpperCase();
    if (!STANCES.includes(stance)) return err(`positionStance must be one of ${STANCES.join(", ")}.`);
    data.positionStance = stance;
  }
  for (const field of ["targetBuyPrice", "targetSellPrice"] as const) {
    if (body[field] !== undefined) {
      const value = body[field];
      data[field] = value === null || value === "" ? null : Number(value);
      if (data[field] !== null && (typeof data[field] !== "number" || Number.isNaN(data[field] as number))) {
        return err(`${field} must be a number or null.`);
      }
    }
  }
  if (body.name !== undefined && typeof body.name === "string") data.name = body.name;
  if (body.assetClass !== undefined) data.assetClass = body.assetClass === null ? null : String(body.assetClass);
  if (body.group !== undefined) data.group = body.group === null || body.group === "" ? null : String(body.group);

  if (body.isArchived !== undefined) {
    const archived = Boolean(body.isArchived);
    data.isArchived = archived;
    data.archivedAt = archived ? new Date() : null;
    // Archiving an asset archives its transactions; restoring brings them back with it.
    await prisma.transaction.updateMany({
      where: { positionId: id },
      data: { isArchived: archived, archivedAt: archived ? new Date() : null },
    });
  }

  if (Object.keys(data).length === 0) return err("No updatable fields supplied.");

  const updated = await prisma.assetPosition.update({ where: { id }, data });
  return Response.json({ id: updated.id, isArchived: updated.isArchived });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return err("Sign in required.", 401);
  const { id } = await ctx.params;
  const position = await prisma.assetPosition.findFirst({ where: { id, userId: user.id } });
  if (!position) return err("Position not found.", 404);
  if (!position.isArchived) return err("Archive the position before permanently deleting it.");
  await prisma.assetPosition.delete({ where: { id } });
  return Response.json({ ok: true });
}
