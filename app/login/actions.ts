"use server";

import { Prisma } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  clearFailedLogins,
  createSession,
  destroySession,
  hashPassword,
  loginLockMs,
  recordFailedLogin,
  verifyInviteCode,
  verifyPassword,
} from "@/lib/auth";

function safeNext(raw: unknown): string {
  const next = typeof raw === "string" ? raw : "";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/";
}

/** One lockout bucket per client — header is spoofable, good enough to slow a brute force. */
async function clientKey(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local";
}

async function startSession(userId: string): Promise<void> {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, await createSession(userId), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

/**
 * The first account adopts every row created before accounts existed, so a
 * single-user dev.db keeps its portfolio (see schema.prisma header comment).
 * SQLite serializes writes, so a concurrent second registration finds nothing left.
 */
async function claimOrphanedRows(userId: string): Promise<void> {
  await prisma.$transaction([
    prisma.assetPosition.updateMany({ where: { userId: null }, data: { userId } }),
    prisma.transaction.updateMany({ where: { userId: null }, data: { userId } }),
    prisma.userSettings.updateMany({ where: { userId: null }, data: { userId } }),
  ]);
}

export async function login(formData: FormData) {
  const target = safeNext(formData.get("next"));
  const key = await clientKey();
  const lock = loginLockMs(key);
  if (lock > 0) redirect(`/login?error=locked&retry=${Math.ceil(lock / 1000)}&next=${encodeURIComponent(target)}`);

  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const user = await prisma.user.findUnique({ where: { username } });
  if (!user || !verifyPassword(password, user.passwordHash)) {
    recordFailedLogin(key);
    redirect(`/login?error=wrong&next=${encodeURIComponent(target)}`);
  }

  clearFailedLogins(key);
  await startSession(user.id);
  redirect(target);
}

export async function register(formData: FormData) {
  const target = safeNext(formData.get("next"));
  const key = await clientKey();
  const lock = loginLockMs(key);
  if (lock > 0) redirect(`/login?mode=register&error=locked&retry=${Math.ceil(lock / 1000)}&next=${encodeURIComponent(target)}`);

  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const invite = String(formData.get("invite") ?? "");
  const back = `mode=register&next=${encodeURIComponent(target)}`;

  if (!/^[\p{L}\p{N}][\p{L}\p{N}._-]{2,31}$/u.test(username)) {
    redirect(`/login?${back}&error=username`);
  }
  if (password.length < 8) redirect(`/login?${back}&error=short`);
  // A wrong invite code counts toward the same lockout as a wrong password.
  if (!verifyInviteCode(invite)) {
    recordFailedLogin(key);
    redirect(`/login?${back}&error=invite`);
  }

  const firstUser = (await prisma.user.count()) === 0;
  const passwordHash = hashPassword(password);
  const user = await prisma.user.create({ data: { username, passwordHash } }).catch((e: unknown) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return null; // raced another registration
    throw e;
  });
  if (!user) redirect(`/login?${back}&error=taken`);

  if (firstUser) await claimOrphanedRows(user.id);
  clearFailedLogins(key);
  await startSession(user.id);
  redirect(target);
}

export async function logout() {
  const jar = await cookies();
  await destroySession(jar.get(SESSION_COOKIE)?.value);
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}
