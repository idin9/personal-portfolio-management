import { describe, expect, it } from "vitest";
import { SESSION_TTL_MS, clearFailedLogins, loginLockMs, recordFailedLogin, signSession, verifyPassword, verifySession } from "./auth";

describe("session tokens", () => {
  it("verifies its own token and rejects tampering", async () => {
    const now = 1_000_000;
    const token = await signSession("secret", now);
    expect(await verifySession(token, "secret", now)).toBe(true);
    expect(await verifySession(token, "other-secret", now)).toBe(false);
    expect(await verifySession(`${token.slice(0, -2)}xx`, "secret", now)).toBe(false);
    expect(await verifySession("garbage", "secret", now)).toBe(false);
    expect(await verifySession("", "secret", now)).toBe(false);
    expect(await verifySession(undefined, "secret", now)).toBe(false);
  });

  it("stops verifying at the TTL", async () => {
    const now = 1_000_000;
    const token = await signSession("secret", now);
    expect(await verifySession(token, "secret", now + SESSION_TTL_MS - 1)).toBe(true);
    expect(await verifySession(token, "secret", now + SESSION_TTL_MS)).toBe(false);
  });
});

describe("password check", () => {
  it("accepts only the exact password", async () => {
    expect(await verifyPassword("hunter2", "hunter2")).toBe(true);
    expect(await verifyPassword("hunter3", "hunter2")).toBe(false);
    expect(await verifyPassword("", "hunter2")).toBe(false);
    expect(await verifyPassword("hunter2", "")).toBe(false);
  });
});

describe("login lockout", () => {
  it("locks after the 5th failure and unlocks once the lock is served", () => {
    const key = "ip-1";
    clearFailedLogins(key);
    const t0 = 10_000;
    for (let i = 0; i < 4; i++) recordFailedLogin(key, t0 + i);
    expect(loginLockMs(key, t0 + 4)).toBe(0); // 4 failures: still allowed
    recordFailedLogin(key, t0 + 4);
    const lockEnd = t0 + 4 + 60_000; // locked from the 5th failure for 60s
    const locked = loginLockMs(key, t0 + 5);
    expect(locked).toBeGreaterThan(0);
    expect(locked).toBeLessThanOrEqual(60_000);
    expect(loginLockMs(key, lockEnd - 1)).toBeGreaterThan(0);
    expect(loginLockMs(key, lockEnd + 1)).toBe(0); // lock served → counting starts over
    clearFailedLogins(key);
  });

  it("forgets a stale failure window", () => {
    const key = "ip-2";
    clearFailedLogins(key);
    for (let i = 0; i < 5; i++) recordFailedLogin(key, 0);
    expect(loginLockMs(key, 1_000)).toBeGreaterThan(0);
    expect(loginLockMs(key, 20 * 60_000)).toBe(0); // lock (60s) and window (15min) both passed
    clearFailedLogins(key);
  });

  it("keeps clients independent", () => {
    clearFailedLogins("ip-3");
    clearFailedLogins("ip-4");
    for (let i = 0; i < 5; i++) recordFailedLogin("ip-3", 0);
    expect(loginLockMs("ip-3", 1_000)).toBeGreaterThan(0);
    expect(loginLockMs("ip-4", 1_000)).toBe(0);
    clearFailedLogins("ip-3");
  });
});
