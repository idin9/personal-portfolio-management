import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";


const err = (message: string, status = 400) => Response.json({ error: message }, { status });

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return err("Sign in required.", 401);
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return err("Invalid JSON body.");

  // Scoped by owner: someone else's id is simply "not found".
  const tx = await prisma.transaction.findFirst({
    where: { id, userId: user.id },
    include: { soldAllocations: { include: { sellTransaction: true } }, buyAllocations: true },
  });
  if (!tx) return err("Transaction not found.", 404);

  const activeAllocated = tx.soldAllocations
    .filter((a) => !a.sellTransaction.isArchived)
    .reduce((s, a) => s + a.quantityAllocated, 0);

  // Archiving a BUY that still backs active SELLs would silently distort average cost.
  if (body.isArchived === true && tx.type === "BUY" && activeAllocated > 0) {
    const linked = tx.soldAllocations
      .filter((a) => !a.sellTransaction.isArchived)
      .map((a) => ({ id: a.sellTransaction.id, date: a.sellTransaction.date, quantity: a.quantityAllocated }));
    return Response.json(
      {
        error: "This BUY lot still has active SELL allocations. Archive the linked SELL transaction(s) together with it.",
        linkedSells: linked,
      },
      { status: 409 }
    );
  }

  const data: Record<string, unknown> = {};
  if (typeof body.notes === "string" || body.notes === null) data.notes = body.notes;
  if (body.date !== undefined) {
    const d = new Date(String(body.date));
    if (Number.isNaN(d.getTime())) return err("date must be a valid timestamp.");
    data.date = d;
  }
  if (body.pricePerUnit !== undefined) {
    if (typeof body.pricePerUnit !== "number" || body.pricePerUnit < 0) return err("pricePerUnit must be >= 0.");
    data.pricePerUnit = body.pricePerUnit;
  }
  if (body.fees !== undefined) {
    if (typeof body.fees !== "number" || body.fees < 0) return err("fees must be >= 0.");
    data.fees = body.fees;
  }
  if (typeof body.buyingCurrency === "string") data.buyingCurrency = body.buyingCurrency.toUpperCase();
  if (body.amount !== undefined) {
    if (typeof body.amount !== "number" || body.amount <= 0) return err("amount must be > 0.");
    if (tx.type === "BUY" && body.amount < activeAllocated - 1e-8) {
      return err(`amount cannot be lower than the ${activeAllocated} units already sold from this lot.`);
    }
    if (tx.type === "SELL" && tx.buyAllocations.length > 0 && Math.abs(body.amount - tx.amount) > 1e-8) {
      return err("Quantity of a SELL with lot allocations cannot be changed. Archive it and create a new SELL.");
    }
    data.amount = body.amount;
  }
  if (body.isArchived !== undefined) {
    const archived = Boolean(body.isArchived);
    data.isArchived = archived;
    data.archivedAt = archived ? new Date() : null;
  }

  if (Object.keys(data).length === 0) return err("No updatable fields supplied.");

  const updated = await prisma.transaction.update({ where: { id }, data });
  return Response.json({ id: updated.id, isArchived: updated.isArchived });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return err("Sign in required.", 401);
  const { id } = await ctx.params;
  const tx = await prisma.transaction.findFirst({ where: { id, userId: user.id } });
  if (!tx) return err("Transaction not found.", 404);
  if (!tx.isArchived) return err("Archive the transaction before permanently deleting it.");
  await prisma.transaction.delete({ where: { id } });
  return Response.json({ ok: true });
}
