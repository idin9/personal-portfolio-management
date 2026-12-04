// Accounts, passwords and sessions.
//
// One account = one portfolio: every portfolio row carries userId, and each
// request resolves the signed-in user from an opaque session cookie (Session
// row in SQLite, looked up directly by proxy.ts on every request). There is no
// global secret to configure — sessions live in the database.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "./db";

export const SESSION_COOKIE = "portfolio_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/* ------------------------------ passwords ------------------------------ */

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("base64url");
  return `scrypt$${salt}$${scryptSync(password, salt, 32).toString("base64url")}`;
}

export function verifyPassword(provided: string, stored: string): boolean {
  const [algo, salt, hash] = stored.split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const actual = scryptSync(provided, salt, 32);
  const expected = Buffer.from(hash, "base64url");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** INVITE_CODE unset → registration is open (the app's local-first convention). */
export function verifyInviteCode(provided: string): boolean {
  const expected = process.env.INVITE_CODE;
  if (!expected) return true;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ------------------------------ lockout ------------------------------- */
// Brute-force guard: MAX_FAILURES wrong passwords within the window lock that
// client for LOCK_MS. In-memory, so it resets if the server restarts.
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;
const LOCK_MS = 60_000;

const failures = new Map<string, { fails: number; last: number; lockedUntil: number }>();

/** Milliseconds until this client may try again (0 = allowed now). */
export function loginLockMs(key: string, now = Date.now()): number {
  const a = failures.get(key);
  if (!a) return 0;
  if (a.lockedUntil > now) return a.lockedUntil - now;
  if (a.lockedUntil > 0) {
    a.fails = 0; // lock served out — start the count over
    a.lockedUntil = 0;
  }
  if (now - a.last > FAILURE_WINDOW_MS) failures.delete(key);
  return 0;
}

export function recordFailedLogin(key: string, now = Date.now()): void {
  const a = failures.get(key) ?? { fails: 0, last: now, lockedUntil: 0 };
  if (now - a.last > FAILURE_WINDOW_MS) {
    a.fails = 0;
    a.lockedUntil = 0;
  }
  a.fails += 1;
  a.last = now;
  if (a.fails >= MAX_FAILURES) a.lockedUntil = now + LOCK_MS;
  failures.set(key, a);
}

export function clearFailedLogins(key: string): void {
  failures.delete(key);
}

/* ------------------------------ sessions ------------------------------ */

export type SessionUser = { id: string; username: string };

/** Resolve a session cookie to its user (proxy.ts and route handlers both use this). */
export async function verifySessionToken(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { token },
    include: { user: { select: { id: true, username: true } } },
  });
  if (!session || session.expiresAt.getTime() <= Date.now()) return null;
  return session.user;
}

/** The signed-in user for this request, or null. */
export async function currentUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  return verifySessionToken(jar.get(SESSION_COOKIE)?.value);
}

/** Create a session row and return the token to put in the cookie. */
export async function createSession(userId: string): Promise<string> {
  const now = Date.now();
  const token = randomBytes(32).toString("base64url");
  await prisma.$transaction([
    prisma.session.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }), // opportunistic cleanup
    prisma.session.create({ data: { token, userId, expiresAt: new Date(now + SESSION_TTL_MS) } }),
  ]);
  return token;
}

export async function destroySession(token: string | undefined | null): Promise<void> {
  if (token) await prisma.session.deleteMany({ where: { token } });
}
