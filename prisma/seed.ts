import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const BUY = "BUY" as const;
const SELL = "SELL" as const;

interface LotSpec {
  date: string;
  amount: number;
  pricePerUnit: number;
  fees?: number;
  notes?: string;
}

interface PositionSpec {
  ticker: string;
  name: string;
  assetClass: string;
  brokerName: string;
  accountType: string;
  buyingCurrency: string;
  stance?: string;
  targetBuyPrice?: number;
  targetSellPrice?: number;
  lots: LotSpec[];
  sells?: { date: string; amount: number; pricePerUnit: number; fees?: number; fromLot: number }[];
}

const seed: PositionSpec[] = [
  {
    ticker: "GOOG",
    name: "Alphabet Inc.",
    assetClass: "Stock",
    brokerName: "Interactive Brokers",
    accountType: "Taxable",
    buyingCurrency: "USD",
    stance: "HOLD",
    targetBuyPrice: 260,
    targetSellPrice: 300,
    lots: [
      { date: "2026-07-12T14:30:00.000Z", amount: 100, pricePerUnit: 100, notes: "Opening position — thesis: search + cloud durable." },
      { date: "2026-11-24T15:00:00.000Z", amount: 50, pricePerUnit: 40, notes: "Add on weakness after earnings selloff." },
    ],
  },
  {
    ticker: "PTT.BK",
    name: "PTT Public Company Limited",
    assetClass: "Stock",
    brokerName: "InnovestX",
    accountType: "Taxable",
    buyingCurrency: "THB",
    stance: "WATCH",
    targetBuyPrice: 37,
    lots: [
      { date: "2026-03-04T03:00:00.000Z", amount: 500, pricePerUnit: 34.5, fees: 25, notes: "Thai energy major, dividend payer." },
      { date: "2026-09-18T03:00:00.000Z", amount: 300, pricePerUnit: 37.75, fees: 15 },
    ],
    sells: [{ date: "2026-10-02T03:00:00.000Z", amount: 200, pricePerUnit: 39, fees: 12, fromLot: 0 }],
  },
  {
    ticker: "BTC-USD",
    name: "Bitcoin USD",
    assetClass: "Crypto",
    brokerName: "Binance",
    accountType: "Crypto Wallet",
    buyingCurrency: "USD",
    stance: "BUY",
    targetBuyPrice: 58000,
    lots: [
      { date: "2026-01-15T10:00:00.000Z", amount: 0.35, pricePerUnit: 42000, notes: "Core sleeve, 5-year horizon." },
      { date: "2026-08-01T10:00:00.000Z", amount: 0.15, pricePerUnit: 61500, fees: 4.5 },
    ],
  },
  {
    ticker: "AAPL",
    name: "Apple Inc.",
    assetClass: "Stock",
    brokerName: "Schwab",
    accountType: "Retirement",
    buyingCurrency: "USD",
    stance: "HOLD",
    targetSellPrice: 370,
    lots: [{ date: "2025-06-10T14:30:00.000Z", amount: 40, pricePerUnit: 195, fees: 1 }],
  },
];

async function main() {
  await prisma.sellAllocation.deleteMany();
  await prisma.transaction.deleteMany();
  await prisma.assetPosition.deleteMany();
  // Sample rows carry no owner until the first account registers (it claims them);
  // when an account already exists, seed into its portfolio instead.
  const owner = await prisma.user.findFirst();

  for (const spec of seed) {
    const position = await prisma.assetPosition.create({
      data: {
        userId: owner?.id ?? null,
        ticker: spec.ticker,
        name: spec.name,
        assetClass: spec.assetClass,
        brokerName: spec.brokerName,
        accountType: spec.accountType,
        buyingCurrency: spec.buyingCurrency,
        positionStance: spec.stance ?? "HOLD",
        targetBuyPrice: spec.targetBuyPrice ?? null,
        targetSellPrice: spec.targetSellPrice ?? null,
      },
    });

    const lotIds: string[] = [];
    for (const lot of spec.lots) {
      const created = await prisma.transaction.create({
        data: {
          userId: owner?.id ?? null,
          positionId: position.id,
          type: BUY,
          date: new Date(lot.date),
          amount: lot.amount,
          pricePerUnit: lot.pricePerUnit,
          fees: lot.fees ?? 0,
          buyingCurrency: spec.buyingCurrency,
          notes: lot.notes ?? null,
        },
      });
      lotIds.push(created.id);
    }

    for (const sell of spec.sells ?? []) {
      const sellTx = await prisma.transaction.create({
        data: {
          userId: owner?.id ?? null,
          positionId: position.id,
          type: SELL,
          date: new Date(sell.date),
          amount: sell.amount,
          pricePerUnit: sell.pricePerUnit,
          fees: sell.fees ?? 0,
          buyingCurrency: spec.buyingCurrency,
          notes: "Partial trim.",
        },
      });
      await prisma.sellAllocation.create({
        data: {
          buyTransactionId: lotIds[sell.fromLot],
          sellTransactionId: sellTx.id,
          quantityAllocated: sell.amount,
        },
      });
    }
  }

  // One archived record so the Archived tab has something to restore.
  const aapl = await prisma.assetPosition.findFirst({ where: { ticker: "AAPL", brokerName: "Schwab", accountType: "Retirement" } });
  if (aapl) {
    await prisma.transaction.create({
      data: {
        userId: owner?.id ?? null,
        positionId: aapl.id,
        type: SELL,
        date: new Date("2026-05-20T14:30:00.000Z"),
        amount: 10,
        pricePerUnit: 210,
        fees: 0,
        buyingCurrency: "USD",
        notes: "Trimmed into strength — archived by mistake, restore it.",
        isArchived: true,
        archivedAt: new Date(),
      },
    });
  }

  const counts = {
    positions: await prisma.assetPosition.count(),
    transactions: await prisma.transaction.count(),
    allocations: await prisma.sellAllocation.count(),
  };
  console.log("Seeded:", counts);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
