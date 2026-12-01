/*
 * A dated closing-price estimate issued by the forecast service (depentrade_ml).
 * Plain, immutable data: the service owns the model, this app only reads and shows it.
 */

/** The only target the forecast service currently answers. */
export const PRICE_FORECAST_TARGET = "next_session_close_usd";

/** One edge of the supply chain: `supplierId` provides `capabilityId` to `dependentId`. */
export interface RouteStep {
  readonly supplierId: string;
  readonly capabilityId: string;
  readonly dependentId: string;
}

/** How much the estimate moves when one supplier's inputs are reset to their training means. */
export interface SupplierEffect {
  readonly companyId: string;
  /** Positive: today's inputs from this supplier raise the estimate. */
  readonly priceEffectUsd: number;
  /** One path from the supplier to the forecast company, ordered supplier → root. Empty if unknown. */
  readonly route: readonly RouteStep[];
}

/** Price errors measured on held-out sessions after training. */
export interface HoldoutErrors {
  readonly sessions: number;
  readonly maeUsd: number;
  readonly rmseUsd: number;
  readonly mapePercent: number;
}

export interface HoldoutEvaluation {
  /** Errors of the model that produced `expectedCloseUsd`. */
  readonly selectedModel: HoldoutErrors;
  /** Naive benchmark: carrying the previous close forward. */
  readonly previousClose: HoldoutErrors;
  /** Share of holdout sessions whose close fell inside the 80% interval. */
  readonly intervalCoverage: number;
}

export type IssueTiming = "before_us_open" | "during_us_session_using_preopen_inputs";

export interface PriceForecast {
  readonly companyId: string;
  /** ISO date of the Nasdaq session whose close is forecast. */
  readonly session: string;
  /** Inputs published after this instant are excluded (ISO date-time, UTC). */
  readonly cutoffUtc: string;
  /** When the service first recorded this estimate (ISO date-time, UTC). */
  readonly issuedAt: string;
  readonly issueTiming: IssueTiming;
  readonly expectedCloseUsd: number;
  readonly interval80Usd: readonly [low: number, high: number];
  readonly previousSession: string;
  readonly previousCloseUsd: number;
  readonly supplierOnlyEstimateUsd: number;
  readonly supplierReturnEstimateUsd: number;
  readonly selectedModel: string;
  readonly modelVersion: string;
  readonly trainedThrough: string;
  readonly graphReviewedOn: string;
  readonly listedSuppliersAvailable: number;
  readonly sameSessionAsianCloses: number;
  readonly largestSupplierEffects: readonly SupplierEffect[];
  readonly holdout: HoldoutEvaluation;
}

/**
 * Why the service returned no estimate for a valid request. Codes are owned by the
 * service; unknown future codes are passed through unchanged.
 */
export type ForecastWithheldReason =
  | "no_issued_forecast"
  | "no_trading_session"
  | "waiting_for_session_data"
  | "session_closed"
  | "insufficient_supplier_coverage"
  | "refit_required"
  | (string & {});
