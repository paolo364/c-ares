# Email Risk API

Scores an email address or domain for signup fraud, from the edge, in one
request. Built to run unattended: the data it depends on refreshes itself
weekly and redeploys without anyone in the loop.

> This directory is unrelated to c-ares, the DNS library that occupies the rest
> of this repository. It lives here only because that is the repository this
> workspace was attached to, and it touches none of the library's files.

## What it answers

Given `mario@mailinator.com`, a signup form wants to know one thing: *is this a
real, reachable person, or a throwaway?* The API returns a 0-100 risk score, a
band, a boolean recommendation and the reasons behind it.

```jsonc
{
  "email": "throwaway@mailinator.com",
  "domain": "mailinator.com",
  "score": 90,
  "risk": "high",
  "block_recommended": true,
  "checks": {
    "syntax_valid": true,
    "disposable": true,
    "free_provider": false,
    "role_account": false,
    "mx_found": true,
    "null_mx": false,
    "domain_resolves": true,
    "spf_found": true,
    "dmarc_found": false,
    "dns_degraded": false
  },
  "reasons": ["Domain belongs to a known disposable/throwaway mail provider."],
  "took_ms": 41
}
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/v1/check?email=` or `?domain=` | Score one address or domain |
| `POST` | `/v1/check` | Same, body `{"email":"..."}` |
| `POST` | `/v1/check/batch` | Up to 50 items across 9 distinct domains |
| `GET` | `/health` | Liveness probe (unauthenticated) |
| `GET` | `/` | Service description (unauthenticated) |

The batch limit is not arbitrary: each domain costs 5 DNS lookups and a Worker
on the free plan may make 50 subrequests per request. Cached domains are free,
but the limit is enforced on the uncached worst case so behaviour stays
predictable.

## Scoring

Decisive facts set a **floor**; softer signals **add** on top. The highest floor
that fires wins, then modifiers accumulate, then the result is clamped to 0-100.

| Floor | Score | Meaning |
| --- | --- | --- |
| Invalid syntax | 100 | Not a parseable address |
| Null MX (RFC 7505) | 95 | Domain explicitly accepts no mail |
| Unroutable | 95 | No MX and no A/AAAA |
| Disposable | 90 | Known throwaway provider, or a subdomain of one |
| Implicit MX | 55 | No MX but resolves; RFC 5321 §5.1 fallback |

| Modifier | Score |
| --- | --- |
| Role account (`info@`, `sales@`) | +20 |
| Free consumer provider | +8 |
| No SPF record | +6 |
| No DMARC record | +6 |

Bands: **low** 0-24, **medium** 25-64, **high** 65-100.
`block_recommended` is true at 65 and above.

A free provider is deliberately cheap: a Gmail address is normal, not
suspicious. It scores 8 — visible in the response, but nowhere near a block.

### When DNS is unavailable

If lookups fail, the response sets `dns_degraded: true` and the scorer
**withholds every DNS-derived judgement** rather than guessing. A resolver
outage must never turn a legitimate domain into a blocked signup, so a degraded
lookup can only ever lower the score, never raise it.

## Design notes

**Lists are searched, not hydrated.** The 61k-entry blocklist ships as a
sorted, newline-delimited string and is queried by binary search
(`src/lists.ts`). Building a `Set` would cost tens of milliseconds of heap on
every isolate cold start — and cold starts vastly outnumber cache misses.
339 KB gzipped, ~17 probes per lookup, zero start-up cost.

**Subdomains count.** Throwaway services hand out `bob.mailinator.com`, so a
domain is tested against the list along with each of its parents, stopping
before the bare TLD.

**DNS facts are cached per domain, not per address.** A thousand signups from
one corporate domain cost one resolution. Cache API reads do not count against
the subrequest budget, which is what makes the batch endpoint viable. Degraded
answers are never cached: a transient SERVFAIL must not pin a wrong verdict for
an hour.

**The origin is gated.** RapidAPI terminates the customer's key, meters and
bills the call, then forwards a shared secret. Verifying it (in constant time)
is what stops anyone bypassing the marketplace by calling the Worker directly.

## Development

```sh
npm install
npm test          # 75 tests
npm run typecheck
npm run dev       # wrangler dev on localhost
npm run refresh   # rebuild the blocklist from upstream
```

Tests cover the parser against recorded DoH payloads, the binary search
exhaustively against all 61,290 committed entries, and the Worker's routing,
auth and batch limits. No test touches the network.

## The autonomous half

`.github/workflows/emailrisk-refresh.yml` runs every Monday at 04:17 UTC:

1. Rebuild the blocklist from upstream.
2. **Refuse the result** if it fell below 10,000 entries or shrank by more than
   20% — a mangled or truncated upstream stops here rather than silently
   gutting detection.
3. Run the full suite against the new data.
4. Commit only if something changed; deploy only if the commit happened and a
   Cloudflare token exists.

The order is the point. Nobody reviews this deploy, so the tests gate the
commit and the commit gates the ship. An unconfigured repo degrades to "tested
but not deployed" instead of failing red every week.

The guard itself is unit-tested (`test/refresh-guard.test.ts`) rather than
trusted, because it is the only thing between a bad fetch and a Monday deploy
that stops detecting anything.

## Data sources

| Source | Licence | Entries |
| --- | --- | --- |
| [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains) | CC0-1.0 | 8,717 |
| [mailchecker](https://github.com/FGRibreau/mailchecker) | MIT | 56,356 |
| Merged, sanitised, deduplicated | | **61,290** |

Both licences permit commercial redistribution. Free-provider and role-account
lists are curated here (`scripts/gen-static-lists.mjs`); they change on the
order of months, not days, so they are not on the refresh schedule.

## Limits

- A disposable-domain list is inherently a lagging indicator. A provider
  registered this morning is not on it. Weekly refresh narrows the window; it
  does not close it.
- No SMTP probing. Mailbox-level verification needs a connection to the
  destination MX, which is slow, frequently blocked, and gets edge IPs
  blacklisted. This API answers domain-level questions only.
- Role and free-provider detection is list-based, so it is accurate on the
  common cases and blind to the long tail.
