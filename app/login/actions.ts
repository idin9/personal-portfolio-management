"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, SESSION_TTL_MS, clearFailedLogins, loginLockMs, recordFailedLogin, signSession, verifyPassword } from "@/lib/auth";

function safeNext(raw: unknown): string {
  const next = typeof raw === "string" ? raw : "";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/";
}

/** One lockout bucket per client — header is spoofable, good enough to slow a brute force. */
async function clientKey(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local";
}

export async function login(formData: FormData) {
  const target = safeNext(formData.get("next"));
  const expected = process.env.APP_PASSWORD ?? "";
  if (!expected) redirect(target); // auth disabled

  const key = await clientKey();
  const lock = loginLockMs(key);
  if (lock > 0) redirect(`/login?error=locked&retry=${Math.ceil(lock / 1000)}&next=${encodeURIComponent(target)}`);

  if (!(await verifyPassword(String(formData.get("password") ?? ""), expected))) {
    recordFailedLogin(key);
    redirect(`/login?error=wrong&next=${encodeURIComponent(target)}`);
  }

  clearFailedLogins(key);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, await signSession(process.env.SESSION_SECRET || expected), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
  redirect(target);
}

export async function logout() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}
