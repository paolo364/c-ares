// SPDX-License-Identifier: MIT

/**
 * Membership tests against sorted, newline-delimited domain blobs.
 *
 * The lists are embedded in the Worker bundle as plain strings rather than
 * hydrated into a Set: binary search costs no isolate start-up time and no
 * per-isolate heap, which matters because a cold start happens far more often
 * than a cache miss.  Lookup is O(log n) over ~160k entries -- about 18 probes.
 */
const NEWLINE = 10;

export function inSortedBlob(blob: string, needle: string): boolean {
  if (!blob || !needle) return false;

  let lo = 0;
  let hi = blob.length;

  while (lo < hi) {
    const mid = (lo + hi) >> 1;

    // Snap the probe to the line containing it. A probe that lands *on* a
    // separator belongs to the line before it: reading forward from the
    // newline would yield an empty string, which sorts below every domain and
    // would send the search past the very line it needs to examine.
    const probe = blob.charCodeAt(mid) === NEWLINE ? mid - 1 : mid;
    const start = probe < 0 ? 0 : blob.lastIndexOf("\n", probe) + 1;
    let end = blob.indexOf("\n", start);
    if (end === -1) end = blob.length;

    const line = blob.slice(start, end);
    if (line === needle) return true;

    if (line < needle) {
      // Everything up to and including this line is smaller. `end` is at or
      // past `mid` even after the snap-back, so `lo` strictly increases.
      lo = end + 1;
    } else {
      // Everything from this line onward is larger. `start <= probe <= mid`
      // and `mid < hi`, so `hi` strictly decreases.
      hi = start;
    }
  }
  return false;
}

/**
 * Test a domain and each of its registrable parents against a blob.
 *
 * Throwaway providers routinely hand out per-user subdomains
 * (`bob.mailinator.com`), so an exact-match-only test misses most of them.
 * Stops while at least two labels remain, so a bare TLD is never probed.
 */
export function matchesDomainOrParent(blob: string, domain: string): boolean {
  let candidate = domain;
  for (;;) {
    if (inSortedBlob(blob, candidate)) return true;
    const dot = candidate.indexOf(".");
    if (dot === -1) return false;
    const parent = candidate.slice(dot + 1);
    if (!parent.includes(".")) return false;
    candidate = parent;
  }
}
