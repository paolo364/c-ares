// SPDX-License-Identifier: MIT
import { describe, it, expect } from "vitest";
import { resolveDomain, type FetchLike } from "../src/doh.js";

/** Build a fake DoH endpoint from a map of "name|type" -> response body. */
function fakeDoh(routes: Record<string, unknown>, status = 200): FetchLike {
  return async (url: string) => {
    const u = new URL(url);
    const key = `${u.searchParams.get("name")}|${u.searchParams.get("type")}`;
    const body = routes[key] ?? { Status: 3 }; // NXDOMAIN by default
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/dns-json" },
    });
  };
}

const ans = (type: number, data: string, name = "example.com.") => ({
  name, type, TTL: 300, data,
});

describe("resolveDomain", () => {
  it("reads a healthy mail domain", async () => {
    const f = await resolveDomain("example.com", undefined, fakeDoh({
      "example.com|MX": { Status: 0, Answer: [ans(15, "10 mx1.example.com.")] },
      "example.com|A": { Status: 0, Answer: [ans(1, "93.184.216.34")] },
      "example.com|TXT": { Status: 0, Answer: [ans(16, '"v=spf1 include:_spf.example.com ~all"')] },
      "_dmarc.example.com|TXT": { Status: 0, Answer: [ans(16, '"v=DMARC1; p=reject"')] },
    }));
    expect(f).toEqual({
      mx_found: true, null_mx: false, domain_resolves: true,
      spf_found: true, dmarc_found: true, dns_degraded: false,
    });
  });

  it("detects a null MX (RFC 7505) and does not count it as a real MX", async () => {
    for (const data of ["0 .", "0 ."]) {
      const f = await resolveDomain("example.com", undefined, fakeDoh({
        "example.com|MX": { Status: 0, Answer: [ans(15, data)] },
      }));
      expect(f.null_mx, data).toBe(true);
      expect(f.mx_found, data).toBe(false);
    }
  });

  it("does not mistake a real MX at priority 0 for a null MX", async () => {
    const f = await resolveDomain("example.com", undefined, fakeDoh({
      "example.com|MX": { Status: 0, Answer: [ans(15, "0 mx.example.com.")] },
    }));
    expect(f.null_mx).toBe(false);
    expect(f.mx_found).toBe(true);
  });

  it("reassembles a TXT record split into multiple character-strings", async () => {
    // RFC 1035 s3.3.14: records over 255 bytes arrive as several strings.
    const f = await resolveDomain("example.com", undefined, fakeDoh({
      "_dmarc.example.com|TXT": {
        Status: 0,
        Answer: [ans(16, '"v=DMARC1; p=quarantine; rua=mailto:a@b.c" "; pct=100"')],
      },
    }));
    expect(f.dmarc_found).toBe(true);
  });

  it("ignores TXT records that are not SPF or DMARC", async () => {
    const f = await resolveDomain("example.com", undefined, fakeDoh({
      "example.com|TXT": { Status: 0, Answer: [ans(16, '"google-site-verification=abc"')] },
      "_dmarc.example.com|TXT": { Status: 0, Answer: [ans(16, '"some-other-record"')] },
    }));
    expect(f.spf_found).toBe(false);
    expect(f.dmarc_found).toBe(false);
  });

  it("treats NXDOMAIN as a definitive answer, not a failure", async () => {
    const f = await resolveDomain("nope.example", undefined, fakeDoh({}));
    expect(f.dns_degraded).toBe(false);
    expect(f.mx_found).toBe(false);
    expect(f.domain_resolves).toBe(false);
  });

  it("marks SERVFAIL as degraded rather than as an empty answer", async () => {
    const f = await resolveDomain("example.com", undefined, fakeDoh({
      "example.com|MX": { Status: 2 },
    }));
    expect(f.dns_degraded).toBe(true);
  });

  it("marks an HTTP error as degraded", async () => {
    const f = await resolveDomain("example.com", undefined, fakeDoh({}, 502));
    expect(f.dns_degraded).toBe(true);
  });

  it("marks a 200 response with a non-JSON body as degraded", async () => {
    // Exactly what an intercepting proxy returns; parsing it as an empty
    // answer set would silently report every domain as unroutable.
    const f = await resolveDomain("example.com", undefined,
      async () => new Response("Host not in allowlist: cloudflare-dns.com", { status: 200 }));
    expect(f.dns_degraded).toBe(true);
    expect(f.mx_found).toBe(false);
  });

  it("marks a thrown network error as degraded", async () => {
    const f = await resolveDomain("example.com", undefined,
      async () => { throw new Error("ECONNREFUSED"); });
    expect(f.dns_degraded).toBe(true);
  });

  it("falls back to AAAA when the domain is IPv6-only", async () => {
    const f = await resolveDomain("example.com", undefined, fakeDoh({
      "example.com|AAAA": { Status: 0, Answer: [ans(28, "2606:2800:220:1:248:1893:25c8:1946")] },
    }));
    expect(f.domain_resolves).toBe(true);
  });

  it("queries _dmarc as a subdomain of the checked name", async () => {
    const seen: string[] = [];
    await resolveDomain("acme.io", undefined, async (url) => {
      seen.push(new URL(url).searchParams.get("name")!);
      return new Response(JSON.stringify({ Status: 0 }), { status: 200 });
    });
    expect(seen).toContain("acme.io");
    expect(seen).toContain("_dmarc.acme.io");
  });
});
