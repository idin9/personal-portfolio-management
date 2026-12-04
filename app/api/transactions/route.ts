import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getTransactions } from "@/lib/portfolio";
import { effectiveUnitCost, pickLots, remainingQty, validateAllocations, type LotView } from "@/lib/portfolio-math";


export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  const param = req.nextUrl.searchParams.get("archived");
  const archived = param === null ? false : param === "all" ? null : param === "1";
  const transactions = await getTransactions(user.id, archived);
  return Response.json({ transactions });
}

interface AllocationInput {
  buyLotId: string;
  quantity: number;
}

interface CreateTransactionBody {
  type: "BUY" | "SELL";
  date: string;
  ticker: string;
  name?: string;
  assetClass?: string;
  group?: string | null;
  brokerName: string;
  accountType: string;
  buyingCurrency: string;
  amount: number;
  pricePerUnit: number;
  fees?: number;
  notes?: string;
  positionStance?: string;
  targetBuyPrice?: number | null;
  targetSellPrice?: number | null;
  allocations?: AllocationInput[];
}

const err = (message: string, status = 400) => Response.json({ error: message }, { status });

type PositionWithAllocations = {
  transactions: {
    id: string;
    type: string;
    date: Date;
    amount: number;
    pricePerUnit: number;
    fees: number;
    buyingCurrency: string;
    isArchived: boolean;
    soldAllocations: { quantityAllocated: number; sellTransaction: { isArchived: boolean } }[];
  }[];
};

function openLotsOf(position: PositionWithAllocations): LotView[] {
  return position.transactions
    .filter((t) => t.type === "BUY" && !t.isArchived)
    .map((b) => {
      const allocated = b.soldAllocations
        .filter((a) => !a.sellTransaction.isArchived)
        .reduce((s, a) => s + a.quantityAllocated, 0);
      const rem = remainingQty(b.amount, allocated);
      const eff = effectiveUnitCost(b.pricePerUnit, b.fees, b.amount);
      return {
        id: b.id,
        date: b.date.toISOString(),
        originalQty: b.amount,
        remainingQty: rem,
        pricePerUnit: b.pricePerUnit,
        fees: b.fees,
        currency: b.buyingCurrency,
        isArchived: b.isArchived,
        effectiveUnitCost: eff,
        realizedPnl: 0,
        costBasis: rem * eff,
        status: rem > 0 ? "OPEN" : "CLOSED",
      } satisfies LotView;
    });
}

export async function POST(req: NextRequest) {
  const user = await currentUser();
  if (!user) return err("Sign in required.", 401);
  const body = (await req.json().catch(() => null)) as CreateTransactionBody | null;
  if (!body) return err("Invalid JSON body.");
  if (body.type !== "BUY" && body.type !== "SELL") return err("type must be BUY or SELL.");
  if (!body.ticker?.trim()) return err("ticker is required.");
  if (!body.brokerName?.trim()) return err("brokerName is required.");
  if (!body.accountType?.trim()) return err("accountType is required.");
  if (!body.date || Number.isNaN(Date.parse(body.date))) return err("date must be a valid timestamp.");
  if (!(body.amount > 0)) return err("amount must be greater than 0.");
  if (!(body.pricePerUnit >= 0)) return err("pricePerUnit must be 0 or greater.");

  const date = new Date(body.date);
  const currency = (body.buyingCurrency || "USD").toUpperCase();
  const allocationInput: AllocationInput[] = body.type === "SELL" ? (body.allocations ?? []) : [];

  try {
    const id = await prisma.$transaction(async (tx) => {
      const position = await tx.assetPosition.findFirst({
        where: { userId: user.id, ticker: body.ticker, brokerName: body.brokerName, accountType: body.accountType },
        include: { transactions: { include: { soldAllocations: { include: { sellTransaction: true } } } } },
      });

      let positionId: string;
      if (position) {
        positionId = position.id;
        if (body.positionStance || body.targetBuyPrice !== undefined || body.targetSellPrice !== undefined || body.group !== undefined) {
          await tx.assetPosition.update({
            where: { id: positionId },
            data: {
              ...(body.positionStance ? { positionStance: body.positionStance } : {}),
              ...(body.targetBuyPrice !== undefined ? { targetBuyPrice: body.targetBuyPrice } : {}),
              ...(body.targetSellPrice !== undefined ? { targetSellPrice: body.targetSellPrice } : {}),
              ...(body.group !== undefined ? { group: body.group?.trim() || null } : {}),
            },
          });
        }
      } else {
        const created = await tx.assetPosition.create({
          data: {
            userId: user.id,
            ticker: body.ticker,
            name: body.name?.trim() || body.ticker,
            assetClass: body.assetClass ?? null,
            group: body.group?.trim() || null,
            brokerName: body.brokerName,
            accountType: body.accountType,
            buyingCurrency: currency,
            positionStance: body.positionStance ?? "HOLD",
            targetBuyPrice: body.targetBuyPrice ?? null,
            targetSellPrice: body.targetSellPrice ?? null,
          },
        });
        positionId = created.id;
      }

      if (body.type === "SELL") {
        const lots = openLotsOf(position ?? { transactions: [] });
        const allocations =
          allocationInput.length > 0
            ? allocationInput
            : pickLots(lots, body.amount, "FIFO", body.pricePerUnit);
        const validation = validateAllocations(body.amount, allocations, lots);
        if (validation) throw new Error(validation);

        const sell = await tx.transaction.create({
          data: {
            userId: user.id,
            positionId,
            type: "SELL",
            date,
            amount: body.amount,
            pricePerUnit: body.pricePerUnit,
            fees: body.fees ?? 0,
            buyingCurrency: currency,
            notes: body.notes ?? null,
          },
        });
        await tx.sellAllocation.createMany({
          data: allocations.map((a) => ({
            buyTransactionId: a.buyLotId,
            sellTransactionId: sell.id,
            quantityAllocated: a.quantity,
          })),
        });
        return sell.id;
      }

      const buy = await tx.transaction.create({
        data: {
          userId: user.id,
          positionId,
          type: "BUY",
          date,
          amount: body.amount,
          pricePerUnit: body.pricePerUnit,
          fees: body.fees ?? 0,
          buyingCurrency: currency,
          notes: body.notes ?? null,
        },
      });
      return buy.id;
    });

    return Response.json({ id }, { status: 201 });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Failed to create transaction.";
    const isValidation = message.includes("exceeds") || message.includes("must equal");
    return err(message, isValidation ? 400 : 500);
  }
}
