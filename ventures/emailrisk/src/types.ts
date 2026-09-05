// SPDX-License-Identifier: MIT

/** Facts derived purely from DNS for a single domain. */
export interface DnsFacts {
  /** Domain has at least one MX record. */
  mx_found: boolean;
  /** Domain publishes a null MX (RFC 7505): it explicitly accepts no mail. */
  null_mx: boolean;
  /** Domain has at least one A/AAAA record. */
  domain_resolves: boolean;
  /** Apex TXT contains a v=spf1 record. */
  spf_found: boolean;
  /** _dmarc.<domain> TXT contains a v=DMARC1 record. */
  dmarc_found: boolean;
  /** True when one or more DNS lookups failed (facts are best-effort). */
  dns_degraded: boolean;
}

export interface Checks extends DnsFacts {
  syntax_valid: boolean;
  disposable: boolean;
  free_provider: boolean;
  role_account: boolean;
}

export type RiskBand = "low" | "medium" | "high";

export interface CheckResult {
  /** Echo of the normalized address, or null when only a domain was given. */
  email: string | null;
  /** Normalized (lowercase, IDNA/ASCII) domain. */
  domain: string | null;
  score: number;
  risk: RiskBand;
  block_recommended: boolean;
  checks: Checks;
  /** Human-readable justification for every signal that moved the score. */
  reasons: string[];
}

export interface Env {
  /** Shared secret injected by the RapidAPI gateway. Unset => open (local dev). */
  RAPIDAPI_PROXY_SECRET?: string;
  DOH_ENDPOINT?: string;
}
