import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { toCsv } from "@/lib/csv";


export async function GET() {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in required." }, { status: 401 });
  const txs = await prisma.transaction.findMany({
    where: { userId: user.id },
    include: { position: true },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });

  const rows: unknown[][] = [
    ["type", "date", "ticker", "name", "assetClass", "group", "broker", "account", "amount", "pricePerUnit", "fees", "currency", "notes", "archived"],
    ...txs.map((t) => [
      t.type,
      t.date.toISOString(),
      t.position.ticker,
      t.position.name,
      t.position.assetClass ?? "",
      t.position.group ?? "",
      t.position.brokerName,
      t.position.accountType,
      t.amount,
      t.pricePerUnit,
      t.fees,
      t.buyingCurrency,
      t.notes ?? "",
      t.isArchived ? "1" : "0",
    ]),
  ];

  return new Response(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="portfolio-export-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
