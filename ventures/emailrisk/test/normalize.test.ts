// SPDX-License-Identifier: MIT
import { describe, it, expect } from "vitest";
import { parseEmail, normalizeDomain } from "../src/normalize.js";

describe("normalizeDomain", () => {
  it("lowercases and strips a trailing root dot", () => {
    expect(normalizeDomain("ExAmPle.COM.")).toBe("example.com");
  });

  it("converts IDN to punycode", () => {
    expect(normalizeDomain("bücher.de")).toBe("xn--bcher-kva.de");
    expect(normalizeDomain("caffè.it")).toBe("xn--caff-8oa.it");
  });

  it("rejects hostnames carrying URL structure", () => {
    for (const bad of ["example.com/path", "example.com:8080", "user@example.com", "ex ample.com"]) {
      expect(normalizeDomain(bad)).toBeNull();
    }
  });

  it("rejects malformed labels and TLDs", () => {
    for (const bad of ["example", "-bad.com", "bad-.com", "a..b.com", "example.c", "example.123"]) {
      expect(normalizeDomain(bad)).toBeNull();
    }
  });

  it("accepts an already-punycoded domain", () => {
    expect(normalizeDomain("xn--bcher-kva.de")).toBe("xn--bcher-kva.de");
  });
});

describe("parseEmail", () => {
  it("normalizes case and keeps the address intact", () => {
    const r = parseEmail("  Mario.Rossi@Example.COM ");
    expect(r.valid).toBe(true);
    expect(r.email).toBe("mario.rossi@example.com");
    expect(r.domain).toBe("example.com");
  });

  it("strips a plus tag for the base local part only", () => {
    const r = parseEmail("mario+shopping@example.com");
    expect(r.localPart).toBe("mario+shopping");
    expect(r.baseLocalPart).toBe("mario");
  });

  it("splits on the last @, so the illegal one lands in the local part", () => {
    // "a@b" is only legal quoted, which we reject -- but splitting on the
    // *first* @ would instead have blamed the domain, which is the wrong error.
    const r = parseEmail("a@b@example.com");
    expect(r.valid).toBe(false);
    expect(r.reason).toMatch(/local part/);
  });

  it("rejects structurally broken addresses", () => {
    const bad = ["", "  ", "no-at-sign.com", "@example.com", "user@", "us er@example.com",
                 ".user@example.com", "user.@example.com", "us..er@example.com"];
    for (const b of bad) expect(parseEmail(b).valid, b).toBe(false);
  });

  it("rejects a local part longer than 64 characters", () => {
    expect(parseEmail(`${"a".repeat(65)}@example.com`).valid).toBe(false);
    expect(parseEmail(`${"a".repeat(64)}@example.com`).valid).toBe(true);
  });

  it("gives a reason for every rejection", () => {
    const r = parseEmail("user@nope");
    expect(r.valid).toBe(false);
    expect(r.reason).toBeTruthy();
  });
});
