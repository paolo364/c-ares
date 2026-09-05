// SPDX-License-Identifier: MIT
import { describe, it, expect } from "vitest";
import { inSortedBlob, matchesDomainOrParent } from "../src/lists.js";
import { DISPOSABLE } from "../src/data/disposable.js";
import { FREE_PROVIDERS } from "../src/data/free.js";
import { ROLE_ACCOUNTS } from "../src/data/role.js";

const blob = ["alpha.com", "bravo.com", "charlie.com", "delta.com", "echo.com"].join("\n");

describe("inSortedBlob", () => {
  it("finds every member, including the first and last", () => {
    for (const d of blob.split("\n")) expect(inSortedBlob(blob, d), d).toBe(true);
  });

  it("rejects non-members on both sides of the range and in between", () => {
    for (const d of ["aaa.com", "zzz.com", "bravo.net", "charli.com", "charliee.com"]) {
      expect(inSortedBlob(blob, d), d).toBe(false);
    }
  });

  it("handles degenerate inputs without looping", () => {
    expect(inSortedBlob("", "x.com")).toBe(false);
    expect(inSortedBlob(blob, "")).toBe(false);
    expect(inSortedBlob("only.com", "only.com")).toBe(true);
    expect(inSortedBlob("only.com", "other.com")).toBe(false);
  });

  it("agrees with a Set across the whole real blocklist", () => {
    // The binary search is the one place a subtle bug would silently mislabel
    // customers' traffic, so verify it exhaustively against ground truth.
    const all = DISPOSABLE.split("\n").filter(Boolean);
    const truth = new Set(all);
    expect(all.length).toBeGreaterThan(10000);

    // Exhaustive on the positive side: every single entry must be findable.
    const misses = all.filter((d) => !inSortedBlob(DISPOSABLE, d));
    expect(misses.slice(0, 10), "entries the search failed to find").toEqual([]);

    // Sampled on the negative side: near-misses are the interesting shape.
    for (let i = 0; i < all.length; i += 7) {
      for (const mutated of [`${all[i]!}x`, `x${all[i]!}`, all[i]!.slice(0, -1)]) {
        if (!truth.has(mutated)) expect(inSortedBlob(DISPOSABLE, mutated), mutated).toBe(false);
      }
    }
  });

  it("keeps every embedded list sorted and deduplicated", () => {
    for (const [name, b] of Object.entries({ DISPOSABLE, FREE_PROVIDERS, ROLE_ACCOUNTS })) {
      const lines = b.split("\n").filter(Boolean);
      const sorted = [...lines].sort();
      expect(lines, `${name} must be sorted`).toEqual(sorted);
      expect(new Set(lines).size, `${name} must be deduplicated`).toBe(lines.length);
    }
  });
});

describe("matchesDomainOrParent", () => {
  const list = ["mailinator.com", "temp.co.uk"].join("\n");

  it("matches an exact domain", () => {
    expect(matchesDomainOrParent(list, "mailinator.com")).toBe(true);
  });

  it("matches per-user subdomains", () => {
    expect(matchesDomainOrParent(list, "bob.mailinator.com")).toBe(true);
    expect(matchesDomainOrParent(list, "a.b.c.mailinator.com")).toBe(true);
  });

  it("does not match unrelated domains or a bare TLD", () => {
    expect(matchesDomainOrParent(list, "mailinator.net")).toBe(false);
    expect(matchesDomainOrParent(list, "notmailinator.com")).toBe(false);
    expect(matchesDomainOrParent("com", "example.com")).toBe(false);
  });
});
