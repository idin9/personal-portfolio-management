import { NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

const err = (message: string, status = 400) => Response.json({ error: message }, { status });

/** Rename a group on every position that uses it (merges into an existing name when target exists). */
export async function PATCH(req: NextRequest) {
  const user = await currentUser();
  if (!user) return err("Sign in required.", 401);
  const body = (await req.json().catch(() => null)) as { from?: unknown; to?: unknown } | null;
  if (!body) return err("Invalid JSON body.");
  if (typeof body.from !== "string" || !body.from.trim()) return err("from must be a non-empty group name.");
  if (typeof body.to !== "string" || !body.to.trim()) return err("to must be a non-empty group name.");
  const from = body.from.trim();
  const to = body.to.trim();
  if (from === to) return err("New group name is unchanged.");

  const result = await prisma.assetPosition.updateMany({ where: { userId: user.id, group: from }, data: { group: to } });
  if (result.count === 0) return err(`No positions found in group "${from}".`, 404);
  return Response.json({ updated: result.count, from, to });
}
