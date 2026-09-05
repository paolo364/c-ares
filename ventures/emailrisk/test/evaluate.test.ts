// SPDX-License-Identifier: MIT
import { describe, it, expect } from "vitest";
import { evaluate, score, bandFor, WEIGHTS } from "../src/evaluate.js";
import type { DnsFacts } from "../src/types.js";

/** A fully healthy mail domain: MX, SPF and DMARC all present. */
const HEALTHY: DnsFacts = {
  mx_found: true,
  null_mx: false,
  domain_resolves: true,
  spf_found: true,
  dmarc_found: true,
  dns_degraded: false,
};

const facts = (over: Partial<DnsFacts> = {}): DnsFacts => ({ ...HEALTHY, ...over });
const resolverOf = (f: DnsFacts) => async () => f;

describe("score", () => {
  const base = { syntax_valid: true, disposable: false, free_provider: false, role_account: false };

  it("gives a clean corporate address a zero", () => {
    const r = score({ ...base, ...HEALTHY });
    expect(r.score).toBe(0);
    expect(r.risk).toBe("low");
  });

  it("short-circuits on invalid syntax", () => {
    const r = score({ ...base, ...HEALTHY, syntax_valid: false });
    expect(r.score).toBe(100);
    expect(r.risk).toBe("high");
    expect(r.reasons).toHaveLength(1);
  });

  it("treats a null MX as decisive", () => {
    const r = score({ ...base, ...facts({ mx_found: false, null_mx: true }) });
    expect(r.score).toBeGreaterThanOrEqual(WEIGHTS.floors.null_mx);
    expect(r.reasons.join(" ")).toMatch(/RFC 7505/);
  });

  it("scores a domain with no MX but an A record as implicit-MX, not unroutable", () => {
    const r = score({ ...base, ...facts({ mx_found: false, domain_resolves: true }) });
    expect(r.score).toBeGreaterThanOrEqual(WEIGHTS.floors.implicit_mx);
    expect(r.score).toBeLessThan(WEIGHTS.floors.unroutable);
    expect(r.reasons.join(" ")).toMatch(/implicit-MX/);
  });

  it("flags an unroutable domain", () => {
    const r = score({ ...base, ...facts({ mx_found: false, domain_resolves: false }) });
    expect(r.score).toBeGreaterThanOrEqual(WEIGHTS.floors.unroutable);
  });

  it("never claims unroutability when DNS itself failed", () => {
    const r = score({
      ...base,
      ...facts({ mx_found: false, domain_resolves: false, dns_degraded: true }),
    });
    expect(r.score).toBeLessThan(WEIGHTS.floors.unroutable);
    expect(r.reasons.join(" ")).toMatch(/unverified/);
  });

  it("does not penalise SPF/DMARC posture when DNS is degraded", () => {
    const degraded = score({
      ...base,
      ...facts({ spf_found: false, dmarc_found: false, dns_degraded: true }),
    });
    expect(degraded.score).toBe(0);
  });

  it("stacks modifiers additively", () => {
    const roleOnly = score({ ...base, ...HEALTHY, role_account: true });
    expect(roleOnly.score).toBe(WEIGHTS.modifiers.role_account);

    const both = score({ ...base, ...HEALTHY, role_account: true, free_provider: true });
    expect(both.score).toBe(WEIGHTS.modifiers.role_account + WEIGHTS.modifiers.free_provider);
  });

  it("clamps to 100 when signals pile up", () => {
    const r = score({
      ...base,
      ...facts({ mx_found: false, domain_resolves: false, spf_found: false, dmarc_found: false }),
      disposable: true,
      role_account: true,
      free_provider: true,
    });
    expect(r.score).toBe(100);
  });

  it("maps scores to bands at the documented boundaries", () => {
    expect(bandFor(WEIGHTS.bands.medium - 1)).toBe("low");
    expect(bandFor(WEIGHTS.bands.medium)).toBe("medium");
    expect(bandFor(WEIGHTS.bands.high - 1)).toBe("medium");
    expect(bandFor(WEIGHTS.bands.high)).toBe("high");
  });
});

describe("evaluate", () => {
  it("blocks a known disposable provider", async () => {
    const r = await evaluate("throwaway@mailinator.com", { resolver: resolverOf(HEALTHY) });
    expect(r.checks.disposable).toBe(true);
    expect(r.risk).toBe("high");
    expect(r.block_recommended).toBe(true);
  });

  it("blocks a per-user subdomain of a disposable provider", async () => {
    const r = await evaluate("bob@bob.mailinator.com", { resolver: resolverOf(HEALTHY) });
    expect(r.checks.disposable).toBe(true);
    expect(r.block_recommended).toBe(true);
  });

  it("lets a normal Gmail address through", async () => {
    const r = await evaluate("mario.rossi@gmail.com", { resolver: resolverOf(HEALTHY) });
    expect(r.checks.disposable).toBe(false);
    expect(r.checks.free_provider).toBe(true);
    expect(r.risk).toBe("low");
    expect(r.block_recommended).toBe(false);
  });

  it("detects role accounts and ignores the plus tag", async () => {
    const r = await evaluate("info+eu@example.com", { resolver: resolverOf(HEALTHY) });
    expect(r.checks.role_account).toBe(true);
  });

  it("accepts a bare domain and reports no email", async () => {
    const r = await evaluate("example.com", { resolver: resolverOf(HEALTHY) });
    expect(r.email).toBeNull();
    expect(r.domain).toBe("example.com");
  });

  it("rejects malformed input without touching DNS", async () => {
    let called = false;
    const r = await evaluate("not-an-email", {
      resolver: async () => { called = true; return HEALTHY; },
    });
    expect(called).toBe(false);
    expect(r.score).toBe(100);
    expect(r.block_recommended).toBe(true);
    expect(r.checks.syntax_valid).toBe(false);
  });

  it("normalizes an IDN domain before checking it", async () => {
    const r = await evaluate("mario@bücher.de", { resolver: resolverOf(HEALTHY) });
    expect(r.domain).toBe("xn--bcher-kva.de");
    expect(r.email).toBe("mario@xn--bcher-kva.de");
  });

  it("skips DNS entirely when asked", async () => {
    const r = await evaluate("mario@example.com", { skipDns: true });
    expect(r.checks.dns_degraded).toBe(true);
  });
});
