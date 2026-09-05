// SPDX-License-Identifier: MIT

export interface ParsedAddress {
  valid: boolean;
  /** Normalized "local@domain", or null if invalid. */
  email: string | null;
  localPart: string | null;
  /** Local part with any "+tag" suffix removed, used for role detection. */
  baseLocalPart: string | null;
  /** Lowercase, IDNA-encoded (punycode) domain, or null if invalid. */
  domain: string | null;
  reason: string | null;
}

/**
 * Characters permitted unquoted in a local part (RFC 5322 atext, plus dot).
 * Quoted local parts ("weird name"@x.com) are legal but vanishingly rare in
 * signup flows and are rejected here rather than parsed half-correctly.
 */
const ATEXT = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/;

const MAX_LOCAL = 64;
const MAX_DOMAIN = 253;

/**
 * Normalize a bare domain to lowercase ASCII (IDNA/punycode).
 * Returns null when the input is not a plausible hostname.
 */
export function normalizeDomain(input: string): string | null {
  let d = input.trim().toLowerCase();
  if (!d) return null;

  // Strip a single trailing dot (fully-qualified form).
  if (d.endsWith(".")) d = d.slice(0, -1);

  // Reject anything carrying URL structure; we want a hostname only.
  if (/[\s/:?#@\\[\]]/.test(d)) return null;
  if (!d.includes(".")) return null;

  // Delegate IDNA ToASCII to the platform URL parser.
  let ascii: string;
  try {
    const u = new URL(`http://${d}/`);
    ascii = u.hostname;
  } catch {
    return null;
  }
  // URL parsing can silently mangle input; require it to stay a bare host.
  if (!ascii || ascii !== ascii.toLowerCase()) return null;
  if (ascii.length > MAX_DOMAIN) return null;

  const labels = ascii.split(".");
  if (labels.length < 2) return null;
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return null;
    if (label.startsWith("-") || label.endsWith("-")) return null;
    if (!/^[a-z0-9-]+$/.test(label)) return null;
  }
  // TLD must be alphabetic (or punycode "xn--") and at least 2 chars.
  const tld = labels[labels.length - 1]!;
  if (tld.length < 2) return null;
  if (!/^[a-z]{2,}$/.test(tld) && !tld.startsWith("xn--")) return null;

  return ascii;
}

/** Parse and normalize an email address without touching the network. */
export function parseEmail(input: string): ParsedAddress {
  const fail = (reason: string): ParsedAddress => ({
    valid: false,
    email: null,
    localPart: null,
    baseLocalPart: null,
    domain: null,
    reason,
  });

  const raw = input.trim();
  if (!raw) return fail("empty input");
  if (/\s/.test(raw)) return fail("address contains whitespace");

  const at = raw.lastIndexOf("@");
  if (at <= 0 || at === raw.length - 1) return fail("missing local part or domain");

  const local = raw.slice(0, at);
  const domainRaw = raw.slice(at + 1);

  if (local.length > MAX_LOCAL) return fail("local part exceeds 64 characters");
  if (!ATEXT.test(local)) return fail("local part contains illegal characters");
  if (local.startsWith(".") || local.endsWith(".")) return fail("local part has a leading or trailing dot");
  if (local.includes("..")) return fail("local part has consecutive dots");

  const domain = normalizeDomain(domainRaw);
  if (!domain) return fail("domain is not a valid hostname");

  const localLower = local.toLowerCase();
  const plus = localLower.indexOf("+");
  const baseLocalPart = plus > 0 ? localLower.slice(0, plus) : localLower;

  return {
    valid: true,
    email: `${localLower}@${domain}`,
    localPart: localLower,
    baseLocalPart,
    domain,
    reason: null,
  };
}
