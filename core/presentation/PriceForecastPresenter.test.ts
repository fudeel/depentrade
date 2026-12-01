import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { PriceForecastOutcome, PriceForecastService } from "@/core/application/ports/PriceForecastService";
import { createApplication } from "@/core/container";
import { seedDataset } from "@/core/infrastructure/seed";
import { parseForecastResponse } from "@/core/infrastructure/forecast/ForecastResponseParser";
import { DependencyChainPresenter } from "./DependencyChainPresenter";
import { PriceForecastPresenter } from "./PriceForecastPresenter";

const archived = JSON.parse(readFileSync(new URL("../../depentrade_ml/forecasts/2026-12-01.json", import.meta.url), "utf8"));

function app(outcome: PriceForecastOutcome) {
  const forecasts = { forecast: vi.fn(async () => outcome) } satisfies PriceForecastService;
  return { application: createApplication(seedDataset, forecasts), forecasts };
}

async function present(outcome: PriceForecastOutcome, now = new Date("2026-12-01T16:00:00Z")) {
  const { application } = app(outcome);
  const chain = new DependencyChainPresenter().present(await application.getDependencyChain.execute({ companyId: "nvidia" }));
  const reading = await application.getPriceForecast.execute({ companyId: "nvidia", now });
  return new PriceForecastPresenter().present(reading, chain);
}

describe("GetPriceForecast", () => {
  it("asks for the session on the request's UTC date", async () => {
    const { application, forecasts } = app({ status: "not_covered" });
    // 23:30 in New York on Dec 1 is already Dec 2 in UTC.
    const reading = await application.getPriceForecast.execute({ companyId: "nvidia", now: new Date("2026-12-01T23:30:00-05:00") });
    expect(forecasts.forecast).toHaveBeenCalledWith({ companyId: "nvidia", session: "2026-12-02" });
    expect(reading.session).toBe("2026-12-02");
  });

  it("does not call the service for an id that cannot exist", async () => {
    const { application, forecasts } = app({ status: "not_covered" });
    const reading = await application.getPriceForecast.execute({ companyId: "../admin", now: new Date() });
    expect(reading.outcome).toEqual({ status: "not_covered" });
    expect(forecasts.forecast).not.toHaveBeenCalled();
  });
});

describe("PriceForecastPresenter", () => {
  it("names suppliers and capabilities from the chain", async () => {
    const view = await present(parseForecastResponse(archived, { companyId: "nvidia", session: "2026-12-01" }));
    expect(view?.status).toBe("issued");
    if (view?.status !== "issued") return;
    expect(view.companyName).toBe("NVIDIA");
    expect(view.changePercent).toBeCloseTo((152.9976 / 152.55 - 1) * 100, 2);
    expect(view.model).toEqual({ label: "Supplier returns applied to the previous close", version: "cd7d315de2b7", trainedThrough: "2026-11-30" });
    const [first] = view.supplierEffects;
    expect(first.name).toBe("GlobalWafers");
    expect(first.domainId).not.toBeNull();
    expect(first.route).toEqual([
      { capability: "Silicon wafers", dependent: "TSMC" },
      { capability: "Leading-edge foundry", dependent: "NVIDIA" },
    ]);
  });

  it("hides the panel when the service does not cover the company", async () => {
    expect(await present({ status: "not_covered" })).toBeNull();
  });

  it("explains withheld forecasts, with a fallback for unknown reasons", async () => {
    expect(await present({ status: "withheld", reason: "no_trading_session" })).toMatchObject({ status: "withheld", message: expect.stringContaining("Nasdaq is closed") });
    expect(await present({ status: "withheld", reason: "something_new" })).toMatchObject({ message: "No forecast is available for this session." });
  });

  it("offers a retry only for transient failures", async () => {
    expect(await present({ status: "failed", failure: "unreachable" })).toMatchObject({ message: "Forecast temporarily unavailable.", retryable: true });
    expect(await present({ status: "failed", failure: "unauthorized" })).toMatchObject({ retryable: false });
  });
});
