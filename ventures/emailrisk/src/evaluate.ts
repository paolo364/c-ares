// SPDX-License-Identifier: MIT
import { resolveDomain } from "./doh.js";
import { matchesDomainOrParent, inSortedBlob } from "./lists.js";
import { DISPOSABLE } from "./data/disposable.js";
import { FREE_PROVIDERS } from "./data/free.js";
import { ROLE_ACCOUNTS } from "./data/role.js";
import type { CheckResult, Checks, DnsFacts, RiskBand } from "./types.js";
import { parseEmail, normalizeDomain } from "./normalize.js";

/**
 * Scoring weights. Documented and exported so callers can reason about (and
 * tests can pin) exactly why an address scored what it did.
 *
 * "Floors" are decisive facts: the score can never fall below the highest
 * floor that fired. "Modifiers" are additive nudges on top of that.
 */
export const WEIGHTS = {
  floors: {
    syntax_invalid: 100,
    null_mx: 95,
    unroutable: 95,
    disposable: 90,
    /** No MX but an A/AAAA exists: RFC 5321 s5.1 implicit-MX fallback. */
    implicit_mx: 55,
  },
  modifiers: {
    role_account: 20,
    free_provider: 8,
    no_spf: 6,
    no_dmarc: 6,
  },
  bands: { medium: 25, high: 65 },
} as const;

export function bandFor(score: number): RiskBand {
  if (score >= WEIGHTS.bands.high) return "high";
  if (score >= WEIGHTS.bands.medium) return "medium";
  return "low";
}

const NO_DNS: DnsFacts = {
  mx_found: false,
  null_mx: false,
  domain_resolves: false,
  spf_found: false,
  dmarc_found: false,
  dns_degraded: true,
};

/** Pure scoring step: no I/O, fully deterministic, trivially testable. */
export function score(checks: Checks): { score: number; risk: RiskBand; reasons: string[] } {
  const reasons: string[] = [];
  let floor = 0;
  let mods = 0;

  const raiseFloor = (v: number, why: string) => {
    if (v > floor) floor = v;
    reasons.push(why);
  };

  if (!checks.syntax_valid) {
    raiseFloor(WEIGHTS.floors.syntax_invalid, "Address is not syntactically valid.");
    return { score: 100, risk: "high", reasons };
  }

  if (checks.disposable) {
    raiseFloor(WEIGHTS.floors.disposable, "Domain belongs to a known disposable/throwaway mail provider.");
  }

  if (checks.null_mx) {
    raiseFloor(WEIGHTS.floors.null_mx, "Domain publishes a null MX (RFC 7505); it accepts no mail.");
  } else if (!checks.mx_found && !checks.domain_resolves) {
    // Only claim unroutability when DNS actually answered.
    if (!checks.dns_degraded) {
      raiseFloor(WEIGHTS.floors.unroutable, "Domain has no MX and does not resolve; mail cannot be delivered.");
    } else {
      reasons.push("DNS lookups were incomplete; delivery facts are unverified.");
    }
  } else if (!checks.mx_found && checks.domain_resolves) {
    raiseFloor(WEIGHTS.floors.implicit_mx, "Domain has no MX record; delivery would rely on the RFC 5321 implicit-MX fallback.");
  }

  if (checks.role_account) {
    mods += WEIGHTS.modifiers.role_account;
    reasons.push("Local part is a role account (shared mailbox), not an individual.");
  }
  if (checks.free_provider) {
    mods += WEIGHTS.modifiers.free_provider;
    reasons.push("Domain is a free consumer mail provider.");
  }

  // DNS-posture nudges only make sense once we know the domain handles mail.
  if (!checks.dns_degraded && (checks.mx_found || checks.domain_resolves)) {
    if (!checks.spf_found) {
      mods += WEIGHTS.modifiers.no_spf;
      reasons.push("Domain publishes no SPF record.");
    }
    if (!checks.dmarc_found) {
      mods += WEIGHTS.modifiers.no_dmarc;
      reasons.push("Domain publishes no DMARC record.");
    }
  }

  const total = Math.max(0, Math.min(100, floor + mods));
  if (reasons.length === 0) reasons.push("No risk signals detected.");
  return { score: total, risk: bandFor(total), reasons };
}

export interface EvaluateOptions {
  dohEndpoint?: string;
  /** Skip all DNS work (syntax + list checks only). Much faster. */
  skipDns?: boolean;
  /** Injectable resolver, so the Worker can supply a cached one and tests a fake. */
  resolver?: (domain: string) => Promise<DnsFacts>;
}

/** Full evaluation of an email address or a bare domain. */
export async function evaluate(input: string, opts: EvaluateOptions = {}): Promise<CheckResult> {
  const asEmail = input.includes("@");
  const parsed = asEmail ? parseEmail(input) : null;
  const domain = asEmail ? parsed!.domain : normalizeDomain(input);

  if (!domain) {
    const checks: Checks = {
      ...NO_DNS,
      dns_degraded: false,
      syntax_valid: false,
      disposable: false,
      free_provider: false,
      role_account: false,
    };
    const s = score(checks);
    return {
      email: null,
      domain: null,
      score: s.score,
      risk: s.risk,
      block_recommended: true,
      checks,
      reasons: [parsed?.reason ?? "Input is not a valid email address or domain.", ...s.reasons.slice(1)],
    };
  }

  const resolve = opts.resolver ?? ((d: string) => resolveDomain(d, opts.dohEndpoint));
  const dns = opts.skipDns ? { ...NO_DNS } : await resolve(domain);

  const checks: Checks = {
    ...dns,
    syntax_valid: true,
    disposable: matchesDomainOrParent(DISPOSABLE, domain),
    free_provider: inSortedBlob(FREE_PROVIDERS, domain),
    role_account: parsed?.baseLocalPart ? inSortedBlob(ROLE_ACCOUNTS, parsed.baseLocalPart) : false,
  };

  const s = score(checks);
  return {
    email: parsed?.email ?? null,
    domain,
    score: s.score,
    risk: s.risk,
    block_recommended: s.score >= WEIGHTS.bands.high,
    checks,
    reasons: s.reasons,
  };
}
