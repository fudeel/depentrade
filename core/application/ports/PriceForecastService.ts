import type { ForecastWithheldReason, PriceForecast } from "@/core/domain/forecast/PriceForecast";

export interface PriceForecastQuery {
  readonly companyId: string;
  /** ISO date (YYYY-MM-DD) of the session to forecast; also the cache key's day. */
  readonly session: string;
}

/**
 * - `unreachable`: transport failure, timeout or a temporary service error; a later read can succeed.
 * - `unauthorized`: the service rejected the credential (check DEPENTRADE_ML_TOKEN).
 * - `rejected`: the service considered the request malformed.
 * - `invalid_response`: the reply broke the contract (wrong company/session or missing fields).
 */
export type PriceForecastFailure = "unreachable" | "unauthorized" | "rejected" | "invalid_response";

export type PriceForecastOutcome =
  | { readonly status: "issued"; readonly forecast: PriceForecast }
  | { readonly status: "withheld"; readonly reason: ForecastWithheldReason }
  /** The service has no model for this company. */
  | { readonly status: "not_covered" }
  | { readonly status: "failed"; readonly failure: PriceForecastFailure };

/** Reads dated price forecasts. Implementations never throw: every failure is an outcome. */
export interface PriceForecastService {
  forecast(query: PriceForecastQuery): Promise<PriceForecastOutcome>;
}
