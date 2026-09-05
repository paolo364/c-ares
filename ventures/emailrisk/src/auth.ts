// SPDX-License-Identifier: MIT
import type { Env } from "./types.js";

/**
 * Gate the Worker behind the RapidAPI gateway.
 *
 * RapidAPI terminates the customer's API key, meters the call, bills it and
 * forwards the request with a shared secret. Verifying that secret is what
 * stops anyone from bypassing the marketplace by calling the origin directly.
 *
 * When RAPIDAPI_PROXY_SECRET is unset the Worker runs open, which is what
 * `wrangler dev` needs locally.
 */
export function authorize(req: Request, env: Env): Response | null {
  const expected = env.RAPIDAPI_PROXY_SECRET;
  if (!expected) return null;

  const got = req.headers.get("X-RapidAPI-Proxy-Secret");
  if (got && timingSafeEqual(got, expected)) return null;

  return new Response(
    JSON.stringify({ error: "unauthorized", message: "Call this API through RapidAPI." }),
    { status: 401, headers: { "content-type": "application/json" } },
  );
}

/** Constant-time comparison; avoids leaking the secret through response timing. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
