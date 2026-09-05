// SPDX-License-Identifier: MIT
import type { DnsFacts } from "./types.js";

const DEFAULT_DOH = "https://cloudflare-dns.com/dns-query";
const TIMEOUT_MS = 4000;

interface DohAnswer {
  name: string;
  type: number;
  TTL: number;
  data: string;
}

interface DohResponse {
  Status: number;
  Answer?: DohAnswer[];
}

/** RR type numbers we care about (RFC 1035 / RFC 3596). */
const RR = { A: 1, AAAA: 28, MX: 15, TXT: 16 } as const;

/** Injectable so tests can drive the parser with recorded DoH payloads. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

async function query(
  endpoint: string,
  name: string,
  type: keyof typeof RR,
  doFetch: FetchLike,
): Promise<DohAnswer[] | null> {
  const url = `${endpoint}?name=${encodeURIComponent(name)}&type=${type}`;
  try {
    const res = await doFetch(url, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    // A captive proxy or error page can answer 200 with non-JSON; treat any
    // body we cannot parse as "unknown" rather than as an empty answer set.
    const body = (await res.json()) as DohResponse;
    if (!body || typeof body.Status !== "number") return null;
    // NOERROR (0) and NXDOMAIN (3) are both authoritative answers; anything
    // else (SERVFAIL, REFUSED, ...) means we genuinely do not know.
    if (body.Status !== 0 && body.Status !== 3) return null;
    return body.Answer ?? [];
  } catch {
    return null;
  }
}

/**
 * TXT rdata arrives quoted and may be split into multiple character-strings
 * (RFC 1035 s3.3.14); a long DMARC/SPF record is reassembled before matching.
 */
function txtValue(data: string): string {
  const chunks = data.match(/"((?:\\.|[^"\\])*)"/g);
  if (!chunks) return data.trim();
  return chunks.map((c) => c.slice(1, -1)).join("");
}

/** Resolve every mail-relevant fact about a domain in one parallel burst. */
export async function resolveDomain(
  domain: string,
  endpoint?: string,
  fetchImpl?: FetchLike,
): Promise<DnsFacts> {
  const doh = endpoint || DEFAULT_DOH;
  const doFetch: FetchLike = fetchImpl ?? ((u, i) => fetch(u, i));

  const [mx, a, aaaa, txt, dmarc] = await Promise.all([
    query(doh, domain, "MX", doFetch),
    query(doh, domain, "A", doFetch),
    query(doh, domain, "AAAA", doFetch),
    query(doh, domain, "TXT", doFetch),
    query(doh, `_dmarc.${domain}`, "TXT", doFetch),
  ]);

  const degraded = [mx, a, aaaa, txt, dmarc].some((r) => r === null);

  const hasType = (rs: DohAnswer[] | null, t: number) =>
    (rs ?? []).some((r) => r.type === t);

  const txtMatches = (rs: DohAnswer[] | null, re: RegExp) =>
    (rs ?? []).some((r) => r.type === RR.TXT && re.test(txtValue(r.data)));

  // RFC 7505: a single "0 ." MX is an explicit declaration that the domain
  // accepts no mail at all -- stronger than merely having no MX.
  const mxRecords = (mx ?? []).filter((r) => r.type === RR.MX);
  const nullMx =
    mxRecords.length === 1 && /^0\s+\.?$/.test(mxRecords[0]!.data.trim());

  return {
    mx_found: mxRecords.length > 0 && !nullMx,
    null_mx: nullMx,
    domain_resolves: hasType(a, RR.A) || hasType(aaaa, RR.AAAA),
    spf_found: txtMatches(txt, /^v=spf1\b/i),
    dmarc_found: txtMatches(dmarc, /^v=DMARC1\b/i),
    dns_degraded: degraded,
  };
}
