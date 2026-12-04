// Single-password access control.
//
// Set APP_PASSWORD in .env.local and every route is gated by proxy.ts.
// Sessions are stateless HMAC-signed expiry tokens in an httpOnly cookie —
// no server session store to lose. APP_PASSWORD unset → auth off (local-first
// default), so set it before the app is reachable from anything but this machine.
// Changing APP_PASSWORD (with no SESSION_SECRET set) invalidates every session.

export const SESSION_COOKIE = "portfolio_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// Brute-force guard: MAX_FAILURES wrong passwords within the window lock that
// client for LOCK_MS. In-memory, so it resets if the server restarts.
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;
const LOCK_MS = 60_000;

const enc = new TextEncoder();
const failures = new Map<string, { fails: number; last: number; lockedUntil: number }>();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, msg: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}

/** Constant-time byte compare — comparison time must not leak the secret. */
function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** `${expiry}.${hmac}` — verifiable without any server-side state. */
export async function signSession(secret: string, now = Date.now()): Promise<string> {
  const exp = now + SESSION_TTL_MS;
  return `${exp}.${b64url(await hmac(secret, String(exp)))}`;
}

export async function verifySession(token: string | undefined | null, secret: string, now = Date.now()): Promise<boolean> {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot < 1) return false;
  const exp = Number(token.slice(0, dot));
  if (!Number.isFinite(exp) || exp <= now) return false;
  let given: Uint8Array;
  try {
    given = Uint8Array.from(atob(token.slice(dot + 1).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch {
    return false;
  }
  return equal(await hmac(secret, token.slice(0, dot)), given);
}

/** Hash both sides first so the comparison takes the same time for any password. */
export async function verifyPassword(provided: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(provided), sha256(expected)]);
  return equal(a, b);
}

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
