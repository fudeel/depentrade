import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { PriceForecastOutcome, PriceForecastQuery, PriceForecastService } from "@/core/application/ports/PriceForecastService";
import { CachingPriceForecastService } from "./CachingPriceForecastService";
import { parseForecastResponse, parseRoute } from "./ForecastResponseParser";
import { HttpPriceForecastService } from "./HttpPriceForecastService";

/** A forecast exactly as the Rust service archived and serves it. */
const issued = JSON.parse(readFileSync(new URL("../../../depentrade_ml/forecasts/2026-12-01.json", import.meta.url), "utf8"));
const query: PriceForecastQuery = { companyId: "nvidia", session: "2026-12-01" };
const withheld = (reason: string) => ({
  company_id: "nvidia",
  target: "next_session_close_usd",
  as_of: "2026-12-01",
  result: { status: "unavailable", reason },
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function service(responses: (Response | Error)[], options: { token?: string; baseUrl?: string } = {}) {
  const fetch = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error("unexpected request");
    if (next instanceof Error) throw next;
    return next;
  });
  const log = vi.fn();
  const http = new HttpPriceForecastService({
    baseUrl: options.baseUrl ?? "http://127.0.0.1:8787",
    token: options.token,
    retryDelayMs: 0,
    fetch: fetch as unknown as typeof globalThis.fetch,
    log,
  });
  return { http, fetch, log };
}

describe("parseForecastResponse (contract with depentrade_ml)", () => {
  it("reads an archived Rust forecast", () => {
    const outcome = parseForecastResponse(issued, query);
    expect(outcome.status).toBe("issued");
    if (outcome.status !== "issued") return;
    const f = outcome.forecast;
    expect(f.expectedCloseUsd).toBeCloseTo(152.9976, 3);
    expect(f.interval80Usd[0]).toBeLessThan(f.expectedCloseUsd);
    expect(f.interval80Usd[1]).toBeGreaterThan(f.expectedCloseUsd);
    expect(f.previousSession).toBe("2026-11-30");
    expect(f.issueTiming).toBe("during_us_session_using_preopen_inputs");
    expect(f.holdout.selectedModel.maeUsd).toBeCloseTo(3.4916, 3);
    expect(f.holdout.previousClose.sessions).toBe(504);
    expect(f.largestSupplierEffects[0]).toEqual({
      companyId: "globalwafers",
      priceEffectUsd: expect.closeTo(0.632, 3),
      route: [
        { supplierId: "globalwafers", capabilityId: "silicon-wafers", dependentId: "tsmc" },
        { supplierId: "tsmc", capabilityId: "leading-edge-foundry", dependentId: "nvidia" },
      ],
    });
  });

  it("reads a withheld forecast, including reasons added later", () => {
    expect(parseForecastResponse(withheld("no_trading_session"), query)).toEqual({ status: "withheld", reason: "no_trading_session" });
    expect(parseForecastResponse(withheld("brand_new_reason"), query)).toEqual({ status: "withheld", reason: "brand_new_reason" });
  });

  it("rejects a forecast for another session, company or target", () => {
    expect(() => parseForecastResponse({ ...issued, as_of: "2026-11-30" }, query)).toThrow(/\$\.as_of/);
    expect(() => parseForecastResponse({ ...issued, company_id: "amd" }, query)).toThrow(/\$\.company_id/);
    expect(() => parseForecastResponse({ ...issued, target: "next_quarter_revenue_decline" }, query)).toThrow(/\$\.target/);
  });

  it("names the field that broke the contract", () => {
    const broken = { ...issued, result: { ...issued.result, expected_close_usd: null } };
    expect(() => parseForecastResponse(broken, query)).toThrow("$.result.expected_close_usd: expected a finite number");
    const inverted = { ...issued, result: { ...issued.result, empirical_interval_80_usd: [160, 150] } };
    expect(() => parseForecastResponse(inverted, query)).toThrow(/low exceeds high/);
  });

  it("parses supplier routes and ignores malformed ones", () => {
    expect(parseRoute("micron --[hbm]--> nvidia")).toEqual([{ supplierId: "micron", capabilityId: "hbm", dependentId: "nvidia" }]);
    expect(parseRoute("nvidia")).toEqual([]);
    expect(parseRoute("micron --[hbm]--> ")).toEqual([]);
  });
});

describe("HttpPriceForecastService", () => {
  it("requests the dated forecast with the bearer credential", async () => {
    const { http, fetch } = service([json(issued)], { token: "s3cret", baseUrl: "http://ml.internal:8787/" });
    expect((await http.forecast(query)).status).toBe("issued");
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe("http://ml.internal:8787/v1/companies/nvidia/forecast?target=next_session_close_usd&as_of=2026-12-01");
    expect(init).toMatchObject({ cache: "no-store", redirect: "error", headers: { Authorization: "Bearer s3cret" } });
  });

  it("sends no Authorization header without a token", async () => {
    const { http, fetch } = service([json(issued)], { token: "" });
    await http.forecast(query);
    const [, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(init.headers).not.toHaveProperty("Authorization");
  });

  it("passes a withheld forecast through", async () => {
    const { http } = service([json(withheld("waiting_for_session_data"))]);
    expect(await http.forecast(query)).toEqual({ status: "withheld", reason: "waiting_for_session_data" });
  });

  it.each([
    [404, { status: "not_covered" }],
    [401, { status: "failed", failure: "unauthorized" }],
    [400, { status: "failed", failure: "rejected" }],
    [500, { status: "failed", failure: "unreachable" }],
  ] as const)("maps HTTP %i without retrying", async (code, expected) => {
    const { http, fetch } = service([json({ error: "x" }, code)]);
    expect(await http.forecast(query)).toEqual(expected);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("retries a 503 once", async () => {
    const { http, fetch } = service([json({ error: "forecast_service_unavailable" }, 503), json(issued)]);
    expect((await http.forecast(query)).status).toBe("issued");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("retries a refused connection once, then reports the service unreachable", async () => {
    const refused = () => new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8787") });
    const { http, fetch, log } = service([refused(), refused()]);
    expect(await http.forecast(query)).toEqual({ status: "failed", failure: "unreachable" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("ECONNREFUSED"));
  });

  it("does not retry a timeout", async () => {
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    const { http, fetch } = service([timeout]);
    expect(await http.forecast(query)).toEqual({ status: "failed", failure: "unreachable" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports a contract break as an invalid response", async () => {
    const { http, log } = service([json({ ...issued, as_of: "2026-11-30" })]);
    expect(await http.forecast(query)).toEqual({ status: "failed", failure: "invalid_response" });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("$.as_of"));
  });

  it("never throws on a misconfigured URL", async () => {
    const { http, fetch } = service([], { baseUrl: "not a url" });
    expect(await http.forecast(query)).toEqual({ status: "failed", failure: "unreachable" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("CachingPriceForecastService", () => {
  const stub = (outcome: PriceForecastOutcome) => {
    const inner = { forecast: vi.fn(async () => outcome) } satisfies PriceForecastService;
    return inner;
  };

  it("serves an issued forecast from memory for the same company and session", async () => {
    const inner = stub(parseForecastResponse(issued, query));
    const cache = new CachingPriceForecastService(inner);
    await cache.forecast(query);
    await cache.forecast(query);
    expect(inner.forecast).toHaveBeenCalledTimes(1);
    await cache.forecast({ ...query, session: "2026-12-02" });
    expect(inner.forecast).toHaveBeenCalledTimes(2);
  });

  it("always re-reads withheld and failed outcomes", async () => {
    for (const outcome of [{ status: "withheld", reason: "waiting_for_session_data" }, { status: "failed", failure: "unreachable" }] as const) {
      const inner = stub(outcome);
      const cache = new CachingPriceForecastService(inner);
      await cache.forecast(query);
      await cache.forecast(query);
      expect(inner.forecast).toHaveBeenCalledTimes(2);
    }
  });

  it("evicts the oldest entry beyond its capacity", async () => {
    const inner = stub(parseForecastResponse(issued, query));
    const cache = new CachingPriceForecastService(inner, 2);
    for (const session of ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-01"]) await cache.forecast({ ...query, session });
    expect(inner.forecast).toHaveBeenCalledTimes(4);
  });
});
