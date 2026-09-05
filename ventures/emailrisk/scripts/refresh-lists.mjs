// SPDX-License-Identifier: MIT
/**
 * Rebuild the embedded domain lists from upstream sources.
 *
 * This is the part of the business that runs unattended: the value of a
 * disposable-domain detector decays daily as new throwaway providers appear,
 * so a weekly refresh is the product improving itself with nobody watching.
 *
 * Because nobody *is* watching, the safety rails matter more than the fetch:
 * a source that returns an empty file, an HTML error page, or a truncated
 * response must never be allowed to silently gut the list.
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, "..", "src", "data");

/** Upstream sources. Both licences permit commercial redistribution. */
const SOURCES = [
  {
    name: "disposable-email-domains",
    licence: "CC0-1.0",
    url: "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf",
    parse: (t) => t.split("\n"),
  },
  {
    name: "mailchecker",
    licence: "MIT",
    url: "https://raw.githubusercontent.com/FGRibreau/mailchecker/master/list.txt",
    parse: (t) => t.split("\n"),
  },
];

/** A batch that loses more than this share of entries is treated as corrupt. */
const MAX_SHRINK = 0.2;
/** Below this, the merged result cannot plausibly be the real blocklist. */
const MIN_PLAUSIBLE = 10000;

/**
 * Decide whether a freshly-merged list may replace the committed one.
 *
 * Exported and pure so the rule that protects an unattended deploy is covered
 * by the same suite that gates it, rather than only exercised in production.
 */
export function decideWrite(mergedSize, existingSize) {
  if (mergedSize < MIN_PLAUSIBLE) {
    return { ok: false, reason: `${mergedSize} domains is below the ${MIN_PLAUSIBLE} floor` };
  }
  if (existingSize !== null && mergedSize < existingSize * (1 - MAX_SHRINK)) {
    return {
      ok: false,
      reason:
        `${mergedSize} domains would shrink the list from ${existingSize} ` +
        `by more than ${MAX_SHRINK * 100}%`,
    };
  }
  return { ok: true, reason: null };
}

const HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

function sanitize(lines) {
  const out = new Set();
  for (const raw of lines) {
    const d = raw.trim().toLowerCase().replace(/\.$/, "");
    if (!d || d.startsWith("#") || d.startsWith("//")) continue;
    if (d.length > 253 || !d.includes(".")) continue;
    if (!HOSTNAME.test(d)) continue;
    out.add(d);
  }
  return out;
}

async function fetchSource(src) {
  const res = await fetch(src.url, {
    headers: { "user-agent": "emailrisk-api/list-refresh" },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  // An HTML error page parses as "lines" perfectly happily; reject it early.
  if (/^\s*</.test(text)) throw new Error("response looks like markup, not a domain list");
  const domains = sanitize(src.parse(text));
  if (domains.size === 0) throw new Error("source yielded zero valid domains");
  return domains;
}

function readExisting(file) {
  if (!existsSync(file)) return null;
  const m = readFileSync(file, "utf8").match(/`([\s\S]*)`/);
  if (!m) return null;
  return new Set(m[1].split("\n").filter(Boolean));
}

function emit(file, constName, domains, note) {
  const sorted = [...domains].sort();
  const body = `// SPDX-License-Identifier: MIT
// GENERATED FILE -- do not edit by hand.
// Regenerate with: npm run refresh
//
// ${note}
// Entries: ${sorted.length}
// Generated: ${new Date().toISOString()}

/** Sorted, newline-delimited. Queried by binary search; see src/lists.ts. */
export const ${constName} = \`${sorted.join("\n")}\`;
`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  return sorted.length;
}

async function main() {
  const merged = new Set();
  const report = [];

  for (const src of SOURCES) {
    try {
      const domains = await fetchSource(src);
      for (const d of domains) merged.add(d);
      report.push(`  ok    ${src.name} (${src.licence}): ${domains.size}`);
    } catch (err) {
      // One bad source must not sink the refresh; the others still carry it.
      report.push(`  FAIL  ${src.name}: ${err.message}`);
    }
  }

  console.log("sources:");
  console.log(report.join("\n"));

  const file = join(DATA_DIR, "disposable.ts");
  const existing = readExisting(file);

  const verdict = decideWrite(merged.size, existing ? existing.size : null);
  if (!verdict.ok) {
    console.error(`refusing to write: ${verdict.reason}`);
    process.exit(1);
  }

  const added = existing ? [...merged].filter((d) => !existing.has(d)).length : merged.size;
  const removed = existing ? [...existing].filter((d) => !merged.has(d)).length : 0;

  const n = emit(
    file,
    "DISPOSABLE",
    merged,
    "Disposable/throwaway mail domains, merged from disposable-email-domains (CC0-1.0) and mailchecker (MIT).",
  );
  console.log(`\nwrote ${n} domains (+${added} / -${removed})`);
}

const invokedDirectly = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (invokedDirectly) {
  main().catch((err) => {
    console.error("refresh failed:", err);
    process.exit(1);
  });
}
