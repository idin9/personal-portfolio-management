import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { parseCsv } from "@/lib/csv";
import { effectiveUnitCost, pickLots, remainingQty, validateAllocations, type LotView } from "@/lib/portfolio-math";


const ALIASES: Record<string, string[]> = {
  type: ["type"],
  date: ["date", "datetime"],
  ticker: ["ticker", "symbol"],
  name: ["name", "assetname"],
  assetClass: ["assetclass", "class"],
  group: ["group", "category"],
  broker: ["broker", "brokername"],
  account: ["account", "accounttype"],
  amount: ["amount", "quantity", "qty"],
  pricePerUnit: ["priceperunit", "price", "cost"],
  fees: ["fees", "fee", "commission"],
  currency: ["currency", "buyingcurrency"],
  notes: ["notes", "note"],
  archived: ["archived", "isarchived"],
};

function mapRow(headers: string[], row: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((h, i) => {
    const key = Object.keys(ALIASES).find((k) => ALIASES[k].includes(h.trim().toLowerCase().replace(/\s+/g, "")));
    if (key && out[key] === undefined) out[key] = (row[i] ?? "").trim();
  });
  return out;
}

const err = (message: string, status = 400) => Response.json({ error: message }, { status });

export async function POST(req: NextRequest) {
  const user = await currentUser();
  if (!user) return err("Sign in required.", 401);
  const body = (await req.json().catch(() => null)) as { csv?: string } | null;
  if (!body?.csv) return err("Provide a csv string in the request body.");

  const rows = parseCsv(body.csv);
  if (rows.length < 2) return err("CSV needs a header row plus at least one transaction.");
  const headers = rows[0];

  const created: string[] = [];
  const errors: string[] = [];

  for (const [index, raw] of rows.slice(1).entries()) {
    const r = mapRow(headers, raw);
    const line = index + 2;
    try {
      const type = (r.type ?? "").toUpperCase();
      const ticker = (r.ticker ?? "").toUpperCase();
      const broker = r.broker ?? "";
      const account = r.account ?? "";
      const amount = Number(r.amount);
      const pricePerUnit = Number(r.pricePerUnit);
      const date = new Date(r.date ?? "");
      if (type !== "BUY" && type !== "SELL") throw new Error("type must be BUY or SELL");
      if (!ticker) throw new Error("ticker is required");
      if (!broker) throw new Error("broker is required");
      if (!account) throw new Error("account is required");
      if (!Number.isFinite(amount) || amount <= 0) throw new Error("amount must be > 0");
      if (!Number.isFinite(pricePerUnit)) throw new Error("price must be a number");
      if (Number.isNaN(date.getTime())) throw new Error("unparseable date");

      const currency = (r.currency || "USD").toUpperCase();
      const fees = Number(r.fees || 0) || 0;
      const notes = r.notes || null;
      const archived = r.archived === "1" || r.archived?.toLowerCase() === "true";

      let position = await prisma.assetPosition.findFirst({
        where: { userId: user.id, ticker, brokerName: broker, accountType: account },
        include: { transactions: { include: { soldAllocations: { include: { sellTransaction: true } } } } },
      });
      if (!position) {
        position = await prisma.assetPosition.create({
          data: {
            userId: user.id,
            ticker,
            name: r.name || ticker,
            assetClass: r.assetClass || null,
            group: r.group || null,
            brokerName: broker,
            accountType: account,
            buyingCurrency: currency,
          },
          include: { transactions: { include: { soldAllocations: { include: { sellTransaction: true } } } } },
        });
      }

      if (type === "BUY") {
        const buy = await prisma.transaction.create({
          data: { userId: user.id, positionId: position.id, type, date, amount, pricePerUnit, fees, buyingCurrency: currency, notes, isArchived: archived, archivedAt: archived ? new Date() : null },
        });
        created.push(buy.id);
        continue;
      }

      // SELL: auto-allocate FIFO across the position's open lots.
      const lots: LotView[] = position.transactions
        .filter((t) => t.type === "BUY" && !t.isArchived)
        .map((b) => {
          const allocated = b.soldAllocations.filter((a) => !a.sellTransaction.isArchived).reduce((s, a) => s + a.quantityAllocated, 0);
          const rem = remainingQty(b.amount, allocated);
          const eff = effectiveUnitCost(b.pricePerUnit, b.fees, b.amount);
          return {
            id: b.id, date: b.date.toISOString(), originalQty: b.amount, remainingQty: rem,
            pricePerUnit: b.pricePerUnit, fees: b.fees, currency: b.buyingCurrency, isArchived: b.isArchived,
            effectiveUnitCost: eff, realizedPnl: 0, costBasis: rem * eff, status: rem > 0 ? "OPEN" : "CLOSED",
          } satisfies LotView;
        });
      const allocations = pickLots(lots, amount, "FIFO", pricePerUnit);
      const problem = validateAllocations(amount, allocations, lots);
      if (problem) throw new Error(problem);

      const sell = await prisma.$transaction(async (tx) => {
        const s = await tx.transaction.create({
          data: { userId: user.id, positionId: position!.id, type, date, amount, pricePerUnit, fees, buyingCurrency: currency, notes, isArchived: archived, archivedAt: archived ? new Date() : null },
        });
        await tx.sellAllocation.createMany({
          data: allocations.map((a) => ({ buyTransactionId: a.buyLotId, sellTransactionId: s.id, quantityAllocated: a.quantity })),
        });
        return s;
      });
      created.push(sell.id);
    } catch (e) {
      errors.push(`Row ${line}: ${e instanceof Error ? e.message : "failed"}`);
    }
  }

  if (created.length === 0 && errors.length > 0) return err(errors.join(" | "));
  return Response.json({ created: created.length, errors }, { status: 207 });
}
