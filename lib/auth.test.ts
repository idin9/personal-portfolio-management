import { afterEach, describe, expect, it } from "vitest";
import { clearFailedLogins, hashPassword, loginLockMs, recordFailedLogin, verifyInviteCode, verifyPassword } from "./auth";

describe("password hashing", () => {
  it("verifies its own hash and rejects everything else", () => {
    const stored = hashPassword("correct horse battery staple");
    expect(verifyPassword("correct horse battery staple", stored)).toBe(true);
    expect(verifyPassword("Correct horse battery staple", stored)).toBe(false);
    expect(verifyPassword("", stored)).toBe(false);
    expect(verifyPassword("x", "not-a-hash")).toBe(false);
    expect(verifyPassword("x", "scrypt$$")).toBe(false);
    expect(verifyPassword("x", "bcrypt$abc$def")).toBe(false);
  });

  it("salts every hash independently", () => {
    expect(hashPassword("same-password")).not.toBe(hashPassword("same-password"));
  });
});

describe("invite code", () => {
  afterEach(() => {
    delete process.env.INVITE_CODE;
  });

  it("requires an exact match while INVITE_CODE is set", () => {
    process.env.INVITE_CODE = "be-early";
    expect(verifyInviteCode("be-early")).toBe(true);
    expect(verifyInviteCode("be-early ")).toBe(false);
    expect(verifyInviteCode("Be-Early")).toBe(false);
    expect(verifyInviteCode("")).toBe(false);
  });

  it("stays open while INVITE_CODE is unset", () => {
    expect(verifyInviteCode("anything")).toBe(true);
    expect(verifyInviteCode("")).toBe(true);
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
