import { describe, expect, it } from "vitest";
import { createYahooGate } from "./market";

function harness(overrides: Parameters<typeof createYahooGate>[0] = {}) {
  let t = 0;
  const slept: number[] = [];
  const gate = createYahooGate({
    now: () => t,
    sleep: async (ms: number) => {
      slept.push(ms);
      t += ms;
    },
    gapMs: 1_000,
    backoffBaseMs: 60_000,
    backoffMaxMs: 240_000,
    ...overrides,
  });
  return { gate, slept, tick: (ms: number) => void (t += ms), now: () => t };
}

describe("Yahoo call gate", () => {
  it("runs the first call immediately and spaces later ones by the gap", async () => {
    const { gate, slept } = harness();
    await gate.call(async () => 1);
    await gate.call(async () => 2);
    expect(slept).toEqual([1_000]);
    // a call after the gap has already passed needs no delay
    const { gate: g2, slept: s2, tick } = harness();
    await g2.call(async () => 1);
    tick(5_000);
    await g2.call(async () => 2);
    expect(s2).toEqual([]);
  });

  it("never runs two Yahoo calls at the same time", async () => {
    const { gate } = harness();
    const order: string[] = [];
    const slow = gate.call(async () => {
      order.push("slow:start");
      await new Promise((r) => setTimeout(r, 20));
      order.push("slow:end");
    });
    const fast = gate.call(async () => {
      order.push("fast");
    });
    await Promise.all([slow, fast]);
    expect(order).toEqual(["slow:start", "slow:end", "fast"]);
  });

  it("cools down after a failure instead of retrying", async () => {
    const { gate, tick } = harness();
    const boom = async (): Promise<number> => {
      throw new Error("HTTP 429");
    };
    await expect(gate.call(boom)).rejects.toThrow("HTTP 429"); // the failing call gets the real error
    tick(5_000);
    await expect(gate.call(boom)).rejects.toThrow(/rate-limiting/); // within cooldown: refused, no Yahoo call
    tick(60_000);
    await expect(gate.call(async () => 1)).resolves.toBe(1); // cooldown over: works again
  });

  it("doubles the cooldown on repeated failures and resets it on success", async () => {
    const { gate, tick } = harness();
    const boom = async (): Promise<number> => {
      throw new Error("HTTP 429");
    };
    await expect(gate.call(boom)).rejects.toThrow();
    tick(60_000);
    await expect(gate.call(boom)).rejects.toThrow(); // second failure → 120s
    await expect(gate.call(async () => 1)).rejects.toThrow(/120s/);
    tick(120_000);
    await expect(gate.call(async () => 1)).resolves.toBe(1); // success clears the backoff…
    await expect(gate.call(boom)).rejects.toThrow();
    await expect(gate.call(async () => 1)).rejects.toThrow(/60s/); // …so the next failure starts over at 60s
  });
});
