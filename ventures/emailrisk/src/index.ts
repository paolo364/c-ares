// SPDX-License-Identifier: MIT
import { authorize } from "./auth.js";
import { resolveDomainCached } from "./cache.js";
import { evaluate } from "./evaluate.js";
import type { CheckResult, Env } from "./types.js";

/**
 * Worker free plan allows 50 subrequests per request and each domain costs 5
 * DNS lookups, so a batch may touch at most 9 distinct uncached domains.
 */
const MAX_BATCH_ITEMS = 50;
const MAX_BATCH_DOMAINS = 9;

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 2), { status, headers: JSON_HEADERS });

const fail = (error: string, message: string, status: number) =>
  json({ error, message }, status);

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...JSON_HEADERS,
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type, x-rapidapi-proxy-secret",
        },
      });
    }

    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/health") return json({ status: "ok" });
    if (path === "/") return json(SERVICE_INFO);

    const denied = authorize(req, env);
    if (denied) return denied;

    const resolver = (d: string) => resolveDomainCached(d, ctx, env.DOH_ENDPOINT);

    try {
      if (path === "/v1/check") return await handleCheck(req, url, resolver);
      if (path === "/v1/check/batch") return await handleBatch(req, resolver);
      return fail("not_found", `No route for ${req.method} ${path}.`, 404);
    } catch (err) {
      console.error("unhandled", err);
      return fail("internal_error", "The request could not be processed.", 500);
    }
  },
};

async function readInput(req: Request, url: URL): Promise<string | null> {
  if (req.method === "GET") {
    return url.searchParams.get("email") ?? url.searchParams.get("domain");
  }
  if (req.method === "POST") {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return null;
    const v = body.email ?? body.domain;
    return typeof v === "string" ? v : null;
  }
  return null;
}

async function handleCheck(
  req: Request,
  url: URL,
  resolver: (d: string) => Promise<import("./types.js").DnsFacts>,
): Promise<Response> {
  if (req.method !== "GET" && req.method !== "POST") {
    return fail("method_not_allowed", "Use GET or POST.", 405);
  }

  const input = await readInput(req, url);
  if (!input) {
    return fail("bad_request", "Provide an 'email' or 'domain' parameter.", 400);
  }
  if (input.length > 320) {
    return fail("bad_request", "Input exceeds the 320-character maximum.", 400);
  }

  const started = Date.now();
  const result = await evaluate(input, { resolver });
  return json({ ...result, took_ms: Date.now() - started });
}

async function handleBatch(
  req: Request,
  resolver: (d: string) => Promise<import("./types.js").DnsFacts>,
): Promise<Response> {
  if (req.method !== "POST") return fail("method_not_allowed", "Use POST.", 405);

  const body = (await req.json().catch(() => null)) as { items?: unknown } | null;
  const items = body?.items;
  if (!Array.isArray(items) || items.length === 0) {
    return fail("bad_request", "Provide a non-empty 'items' array.", 400);
  }
  if (items.length > MAX_BATCH_ITEMS) {
    return fail("bad_request", `A batch may contain at most ${MAX_BATCH_ITEMS} items.`, 400);
  }
  if (!items.every((i) => typeof i === "string" && i.length <= 320)) {
    return fail("bad_request", "Every item must be a string of at most 320 characters.", 400);
  }

  // Reject up front rather than half-resolving: a partially-degraded batch is
  // worse for the caller than a clear error naming the limit.
  const distinct = new Set(
    (items as string[])
      .map((i) => i.slice(i.lastIndexOf("@") + 1).trim().toLowerCase())
      .filter(Boolean),
  );
  if (distinct.size > MAX_BATCH_DOMAINS) {
    return fail(
      "too_many_domains",
      `A batch may span at most ${MAX_BATCH_DOMAINS} distinct domains; this one spans ${distinct.size}.`,
      400,
    );
  }

  const started = Date.now();
  const results: CheckResult[] = await Promise.all(
    (items as string[]).map((i) => evaluate(i, { resolver })),
  );
  return json({ count: results.length, took_ms: Date.now() - started, results });
}

const SERVICE_INFO = {
  service: "Email Risk API",
  version: "1.0.0",
  description:
    "Scores an email address or domain for signup fraud: disposable-provider detection, deliverability (MX / null-MX / implicit-MX) and DNS posture (SPF, DMARC).",
  endpoints: {
    "GET  /v1/check?email=": "Score a single address or domain.",
    "POST /v1/check": "Score a single address or domain. Body: {\"email\":\"...\"}",
    "POST /v1/check/batch": `Score up to ${MAX_BATCH_ITEMS} items across ${MAX_BATCH_DOMAINS} domains. Body: {"items":[...]}`,
    "GET  /health": "Liveness probe.",
  },
  scoring: {
    low: "0-24",
    medium: "25-64",
    high: "65-100 (block_recommended = true)",
  },
} as const;
