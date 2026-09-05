// SPDX-License-Identifier: MIT
import { describe, it, expect } from "vitest";
// @ts-expect-error -- plain ESM script, deliberately untyped
import { decideWrite } from "../scripts/refresh-lists.mjs";

/**
 * These rules are the only thing standing between a bad upstream fetch and a
 * Monday-morning deploy that stops detecting anything. Nobody reviews that
 * deploy, so the rules are tested rather than trusted.
 */
describe("decideWrite", () => {
  const CURRENT = 61000;

  it("accepts a normal week-to-week drift", () => {
    expect(decideWrite(CURRENT + 300, CURRENT).ok).toBe(true);
    expect(decideWrite(CURRENT - 300, CURRENT).ok).toBe(true);
  });

  it("accepts growth of any size", () => {
    expect(decideWrite(CURRENT * 3, CURRENT).ok).toBe(true);
  });

  it("refuses a list gutted by more than 20%", () => {
    const v = decideWrite(Math.floor(CURRENT * 0.79), CURRENT);
    expect(v.ok).toBe(false);
    expect(v.reason).toMatch(/shrink/);
  });

  it("accepts a shrink just inside the threshold", () => {
    expect(decideWrite(Math.ceil(CURRENT * 0.81), CURRENT).ok).toBe(true);
  });

  it("refuses an implausibly small list even on a first run", () => {
    expect(decideWrite(0, null).ok).toBe(false);
    expect(decideWrite(500, null).ok).toBe(false);
    expect(decideWrite(9999, null).reason).toMatch(/floor/);
  });

  it("accepts a plausible first run with nothing to compare against", () => {
    expect(decideWrite(61000, null).ok).toBe(true);
  });

  it("refuses a total upstream outage that yields zero domains", () => {
    expect(decideWrite(0, CURRENT).ok).toBe(false);
  });
});
