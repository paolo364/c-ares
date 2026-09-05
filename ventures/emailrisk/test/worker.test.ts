// SPDX-License-Identifier: MIT
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import worker from "../src/index.js";
import type { Env } from "../src/types.js";

/** Every DNS lookup answers NOERROR with no records unless a test says otherwise. */
function stubDns(body: unknown = { Status: 0, Answer: [] }) {
  vi.stubGlobal("fetch", async () =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/dns-json" },
    }));
}

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const OPEN: Env = {};
const GATED: Env = { RAPIDAPI_PROXY_SECRET: "s3cret-value" };

const call = (path: string, init?: RequestInit, env: Env = OPEN) =>
  worker.fetch(new Request(`https://api.test${path}`, init), env, ctx);

const post = (path: string, body: unknown, env: Env = OPEN) =>
  call(path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }, env);

beforeEach(() => stubDns());
afterEach(() => vi.unstubAllGlobals());

describe("routing", () => {
  it("serves service info at the root", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    expect((await res.json() as any).service).toBe("Email Risk API");
  });

  it("serves a liveness probe", async () => {
    expect((await call("/health")).status).toBe(200);
  });

  it("ignores a trailing slash", async () => {
    expect((await call("/v1/check/?email=a@b.com")).status).toBe(200);
  });

  it("answers CORS preflight", async () => {
    const res = await call("/v1/check", { method: "OPTIONS" });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("404s an unknown route and 405s a wrong method", async () => {
    expect((await call("/v1/nope")).status).toBe(404);
    expect((await call("/v1/check", { method: "DELETE" })).status).toBe(405);
    expect((await call("/v1/check/batch")).status).toBe(405);
  });
});

describe("authorization", () => {
  it("leaves health and info open so uptime checks work unauthenticated", async () => {
    expect((await call("/health", undefined, GATED)).status).toBe(200);
    expect((await call("/", undefined, GATED)).status).toBe(200);
  });

  it("rejects a call that did not come through RapidAPI", async () => {
    expect((await call("/v1/check?email=a@b.com", undefined, GATED)).status).toBe(401);
  });

  it("rejects a wrong secret, including one of a different length", async () => {
    for (const bad of ["nope", "s3cret-valuX", "s3cret-value-longer"]) {
      const res = await call("/v1/check?email=a@b.com",
        { headers: { "X-RapidAPI-Proxy-Secret": bad } }, GATED);
      expect(res.status, bad).toBe(401);
    }
  });

  it("accepts the correct secret", async () => {
    const res = await call("/v1/check?email=a@b.com",
      { headers: { "X-RapidAPI-Proxy-Secret": "s3cret-value" } }, GATED);
    expect(res.status).toBe(200);
  });
});

describe("GET/POST /v1/check", () => {
  it("scores an address passed as a query parameter", async () => {
    const res = await call("/v1/check?email=throwaway@mailinator.com");
    const body = await res.json() as any;
    expect(res.status).toBe(200);
    expect(body.checks.disposable).toBe(true);
    expect(body.block_recommended).toBe(true);
    expect(typeof body.took_ms).toBe("number");
  });

  it("accepts a bare domain parameter", async () => {
    const body = await (await call("/v1/check?domain=mailinator.com")).json() as any;
    expect(body.domain).toBe("mailinator.com");
    expect(body.email).toBeNull();
  });

  it("accepts a JSON body", async () => {
    const body = await (await post("/v1/check", { email: "mario@gmail.com" })).json() as any;
    expect(body.checks.free_provider).toBe(true);
  });

  it("400s a missing, non-string or oversized input", async () => {
    expect((await call("/v1/check")).status).toBe(400);
    expect((await post("/v1/check", { email: 42 })).status).toBe(400);
    expect((await post("/v1/check", {})).status).toBe(400);
    expect((await call(`/v1/check?email=${"a".repeat(330)}@b.com`)).status).toBe(400);
  });

  it("400s a malformed JSON body rather than throwing", async () => {
    const res = await call("/v1/check", { method: "POST", body: "{not json" });
    expect(res.status).toBe(400);
  });
});

describe("POST /v1/check/batch", () => {
  it("scores several addresses at once", async () => {
    const res = await post("/v1/check/batch", {
      items: ["a@mailinator.com", "b@mailinator.com", "mario@gmail.com"],
    });
    const body = await res.json() as any;
    expect(res.status).toBe(200);
    expect(body.count).toBe(3);
    expect(body.results[0].checks.disposable).toBe(true);
    expect(body.results[2].checks.free_provider).toBe(true);
  });

  it("400s an empty or missing items array", async () => {
    expect((await post("/v1/check/batch", { items: [] })).status).toBe(400);
    expect((await post("/v1/check/batch", {})).status).toBe(400);
    expect((await post("/v1/check/batch", { items: "a@b.com" })).status).toBe(400);
  });

  it("400s more than 50 items", async () => {
    const items = Array.from({ length: 51 }, (_, i) => `u${i}@example.com`);
    expect((await post("/v1/check/batch", { items })).status).toBe(400);
  });

  it("400s a batch spanning more distinct domains than the subrequest budget allows", async () => {
    const items = Array.from({ length: 12 }, (_, i) => `u@d${i}.com`);
    const res = await post("/v1/check/batch", { items });
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe("too_many_domains");
  });

  it("allows many addresses so long as they share few domains", async () => {
    const items = Array.from({ length: 40 }, (_, i) => `u${i}@example.com`);
    const res = await post("/v1/check/batch", { items });
    expect(res.status).toBe(200);
    expect((await res.json() as any).count).toBe(40);
  });
});
