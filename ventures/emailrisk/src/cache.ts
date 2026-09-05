// SPDX-License-Identifier: MIT
import { resolveDomain } from "./doh.js";
import type { DnsFacts } from "./types.js";

/** Cache DNS facts for an hour; well under typical MX/SPF TTLs in practice. */
const TTL_SECONDS = 3600;

/**
 * Domain-scoped cache in front of the resolver.
 *
 * DNS facts depend only on the domain, so a thousand signups from the same
 * corporate domain cost one resolution. Cache API reads do not count against
 * the Worker subrequest budget, which is what makes the batch endpoint viable.
 */
export async function resolveDomainCached(
  domain: string,
  ctx: ExecutionContext | null,
  endpoint?: string,
): Promise<DnsFacts> {
  if (typeof caches === "undefined") return resolveDomain(domain, endpoint);

  const key = new Request(`https://dns-facts.invalid/v1/${encodeURIComponent(domain)}`);
  const cache = caches.default;

  const hit = await cache.match(key);
  if (hit) {
    try {
      return (await hit.json()) as DnsFacts;
    } catch {
      /* fall through to a fresh resolution */
    }
  }

  const facts = await resolveDomain(domain, endpoint);

  // Never cache a degraded answer: a transient SERVFAIL must not pin a wrong
  // verdict on a domain for an hour.
  if (!facts.dns_degraded) {
    const res = new Response(JSON.stringify(facts), {
      headers: {
        "content-type": "application/json",
        "cache-control": `public, max-age=${TTL_SECONDS}`,
      },
    });
    const put = cache.put(key, res);
    if (ctx) ctx.waitUntil(put);
    else await put;
  }

  return facts;
}
