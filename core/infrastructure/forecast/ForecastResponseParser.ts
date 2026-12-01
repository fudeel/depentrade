import type { PriceForecastOutcome, PriceForecastQuery } from "@/core/application/ports/PriceForecastService";
import {
  PRICE_FORECAST_TARGET,
  type HoldoutErrors,
  type IssueTiming,
  type RouteStep,
  type SupplierEffect,
} from "@/core/domain/forecast/PriceForecast";

/*
 * Translates the forecast service's JSON (depentrade_ml/src/forecast.rs) into domain data.
 * Every field the UI relies on is checked, so a contract change fails loudly in one place
 * instead of rendering NaN or a forecast for the wrong session.
 */

export class ForecastContractError extends Error {
  constructor(path: string, problem: string) {
    super(`${path}: ${problem}`);
    this.name = "ForecastContractError";
  }
}

type Fields = Record<string, unknown>;

function object(value: unknown, path: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ForecastContractError(path, "expected an object");
  return value as Fields;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string" || value.length === 0) throw new ForecastContractError(path, "expected a non-empty string");
  return value;
}

function isoDate(value: unknown, path: string): string {
  const date = text(value, path);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ForecastContractError(path, "expected YYYY-MM-DD");
  return date;
}

function instant(value: unknown, path: string): string {
  const time = text(value, path);
  if (Number.isNaN(Date.parse(time))) throw new ForecastContractError(path, "expected an ISO date-time");
  return time;
}

function finite(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ForecastContractError(path, "expected a finite number");
  return value;
}

function price(value: unknown, path: string): number {
  const usd = finite(value, path);
  if (usd <= 0) throw new ForecastContractError(path, "expected a positive price");
  return usd;
}

function count(value: unknown, path: string): number {
  const n = finite(value, path);
  if (!Number.isInteger(n) || n < 0) throw new ForecastContractError(path, "expected a non-negative integer");
  return n;
}

function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) throw new ForecastContractError(path, "expected an array");
  return value;
}

/** `"globalwafers --[silicon-wafers]--> tsmc --[leading-edge-foundry]--> nvidia"` → two steps. */
export function parseRoute(route: string): RouteStep[] {
  const parts = route.split(/ --\[|\]--> /);
  if (parts.length < 3 || parts.length % 2 === 0 || parts.some((part) => part.length === 0)) return [];
  const steps: RouteStep[] = [];
  for (let i = 0; i + 2 < parts.length; i += 2) {
    steps.push({ supplierId: parts[i], capabilityId: parts[i + 1], dependentId: parts[i + 2] });
  }
  return steps;
}

function errors(value: unknown, path: string): HoldoutErrors {
  const e = object(value, path);
  return {
    sessions: count(e.sessions, `${path}.sessions`),
    maeUsd: finite(e.mae_usd, `${path}.mae_usd`),
    rmseUsd: finite(e.rmse_usd, `${path}.rmse_usd`),
    mapePercent: finite(e.mape_percent, `${path}.mape_percent`),
  };
}

/** The holdout key the service reports for each selectable model. */
const HOLDOUT_KEY: Readonly<Record<string, string>> = {
  supplier_return: "supplier_return",
  supplier_price: "supplier_only",
};

const ISSUE_TIMINGS: readonly IssueTiming[] = ["before_us_open", "during_us_session_using_preopen_inputs"];

function effect(value: unknown, path: string): SupplierEffect {
  const e = object(value, path);
  const route = e.example_route;
  return {
    companyId: text(e.company_id, `${path}.company_id`),
    priceEffectUsd: finite(e.price_effect_vs_training_mean_usd, `${path}.price_effect_vs_training_mean_usd`),
    route: typeof route === "string" ? parseRoute(route) : [],
  };
}

/** Parses a 200 response for `query`. Throws `ForecastContractError` if it does not match. */
export function parseForecastResponse(body: unknown, query: PriceForecastQuery): PriceForecastOutcome {
  const envelope = object(body, "$");
  if (envelope.company_id !== query.companyId) throw new ForecastContractError("$.company_id", `expected "${query.companyId}"`);
  if (envelope.target !== PRICE_FORECAST_TARGET) throw new ForecastContractError("$.target", `expected "${PRICE_FORECAST_TARGET}"`);
  if (envelope.as_of !== query.session) throw new ForecastContractError("$.as_of", `expected "${query.session}"`);

  const result = object(envelope.result, "$.result");
  if (result.status === "unavailable") {
    return { status: "withheld", reason: text(result.reason, "$.result.reason") };
  }
  if (result.status !== "available") throw new ForecastContractError("$.result.status", "expected available or unavailable");

  if (result.currency !== "USD") throw new ForecastContractError("$.result.currency", 'expected "USD"');
  if (result.session !== query.session) throw new ForecastContractError("$.result.session", `expected "${query.session}"`);

  const interval = list(result.empirical_interval_80_usd, "$.result.empirical_interval_80_usd");
  if (interval.length !== 2) throw new ForecastContractError("$.result.empirical_interval_80_usd", "expected [low, high]");
  const low = price(interval[0], "$.result.empirical_interval_80_usd[0]");
  const high = price(interval[1], "$.result.empirical_interval_80_usd[1]");
  if (low > high) throw new ForecastContractError("$.result.empirical_interval_80_usd", "low exceeds high");

  const timing = envelope.issue_timing as IssueTiming;
  if (!ISSUE_TIMINGS.includes(timing)) throw new ForecastContractError("$.issue_timing", `expected one of ${ISSUE_TIMINGS.join(", ")}`);

  const selectedModel = text(result.selected_model, "$.result.selected_model");
  const holdoutKey = HOLDOUT_KEY[selectedModel];
  if (!holdoutKey) throw new ForecastContractError("$.result.selected_model", `unknown model "${selectedModel}"`);
  const holdout = object(result.holdout, "$.result.holdout");

  return {
    status: "issued",
    forecast: {
      companyId: query.companyId,
      session: query.session,
      cutoffUtc: instant(envelope.cutoff_utc, "$.cutoff_utc"),
      issuedAt: instant(envelope.issued_at, "$.issued_at"),
      issueTiming: timing,
      expectedCloseUsd: price(result.expected_close_usd, "$.result.expected_close_usd"),
      interval80Usd: [low, high],
      previousSession: isoDate(result.previous_session, "$.result.previous_session"),
      previousCloseUsd: price(result.previous_close_usd, "$.result.previous_close_usd"),
      supplierOnlyEstimateUsd: price(result.supplier_only_estimate_usd, "$.result.supplier_only_estimate_usd"),
      supplierReturnEstimateUsd: price(result.supplier_return_estimate_usd, "$.result.supplier_return_estimate_usd"),
      selectedModel,
      modelVersion: text(result.model_version, "$.result.model_version"),
      trainedThrough: isoDate(result.trained_through, "$.result.trained_through"),
      graphReviewedOn: isoDate(result.graph_reviewed, "$.result.graph_reviewed"),
      listedSuppliersAvailable: count(result.listed_suppliers_available, "$.result.listed_suppliers_available"),
      sameSessionAsianCloses: count(result.same_session_asian_closes, "$.result.same_session_asian_closes"),
      largestSupplierEffects: list(result.largest_supplier_effects, "$.result.largest_supplier_effects").map((e, i) =>
        effect(e, `$.result.largest_supplier_effects[${i}]`),
      ),
      holdout: {
        selectedModel: errors(holdout[holdoutKey], `$.result.holdout.${holdoutKey}`),
        previousClose: errors(holdout.previous_close, "$.result.holdout.previous_close"),
        intervalCoverage: finite(holdout.interval_coverage, "$.result.holdout.interval_coverage"),
      },
    },
  };
}
