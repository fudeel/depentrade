import type { PriceForecastReading } from "@/core/application/use-cases/GetPriceForecast";
import type { PriceForecast, SupplierEffect } from "@/core/domain/forecast/PriceForecast";
import type { DependencyChainView, PriceForecastView, SupplierEffectView } from "./view-models";

const WITHHELD: Readonly<Record<string, string>> = {
  no_issued_forecast: "No forecast was issued for this session.",
  no_trading_session: "Nasdaq is closed today. The next forecast is issued after 09:00 UTC on the next trading day.",
  waiting_for_session_data: "Waiting for today’s supplier prices. Forecasts are issued after the 09:00 UTC data cutoff.",
  session_closed: "The session closed before a forecast was issued.",
  insufficient_supplier_coverage: "Too few suppliers have recent prices to issue a forecast.",
  refit_required: "The model needs retraining on the current price data.",
};

const MODEL_LABELS: Readonly<Record<string, string>> = {
  supplier_return: "Supplier returns applied to the previous close",
  supplier_price: "Supplier-only price",
};

/**
 * Maps a forecast reading to the panel's view model, naming suppliers and capabilities
 * from the company's chain so the forecast speaks the same language as the map.
 * Returns null when the forecast service does not cover the company.
 */
export class PriceForecastPresenter {
  present(reading: PriceForecastReading, chain: Pick<DependencyChainView, "companies" | "capabilities" | "nodes">): PriceForecastView | null {
    const base = { companyName: chain.companies[reading.companyId]?.name ?? reading.companyId, session: reading.session };
    const { outcome } = reading;
    switch (outcome.status) {
      case "not_covered":
        return null;
      case "withheld":
        return { ...base, status: "withheld", message: WITHHELD[outcome.reason] ?? "No forecast is available for this session." };
      case "failed":
        return outcome.failure === "unreachable"
          ? { ...base, status: "failed", message: "Forecast temporarily unavailable.", retryable: true }
          : { ...base, status: "failed", message: "Forecast unavailable.", retryable: false };
      case "issued":
        return { ...base, ...this.issued(outcome.forecast, chain) };
    }
  }

  private issued(f: PriceForecast, chain: Pick<DependencyChainView, "companies" | "capabilities" | "nodes">) {
    const domainOf = new Map(chain.nodes.map((n) => [n.companyId, n.domainId]));
    const name = (id: string) => chain.companies[id]?.name ?? id;
    const effect = (e: SupplierEffect): SupplierEffectView => ({
      companyId: e.companyId,
      name: name(e.companyId),
      domainId: domainOf.get(e.companyId) ?? null,
      priceEffectUsd: e.priceEffectUsd,
      route: e.route.map((step) => ({
        capability: chain.capabilities[step.capabilityId]?.name ?? step.capabilityId,
        dependent: name(step.dependentId),
      })),
    });
    return {
      status: "issued" as const,
      expectedCloseUsd: f.expectedCloseUsd,
      interval80Usd: f.interval80Usd,
      previousSession: f.previousSession,
      previousCloseUsd: f.previousCloseUsd,
      changePercent: (f.expectedCloseUsd / f.previousCloseUsd - 1) * 100,
      cutoffUtc: f.cutoffUtc,
      issuedAt: f.issuedAt,
      issuedDuringSession: f.issueTiming === "during_us_session_using_preopen_inputs",
      supplierEffects: f.largestSupplierEffects.map(effect),
      suppliersAvailable: f.listedSuppliersAvailable,
      model: {
        label: MODEL_LABELS[f.selectedModel] ?? f.selectedModel,
        version: f.modelVersion.slice(0, 12),
        trainedThrough: f.trainedThrough,
      },
      holdout: {
        sessions: f.holdout.selectedModel.sessions,
        modelMaeUsd: f.holdout.selectedModel.maeUsd,
        previousCloseMaeUsd: f.holdout.previousClose.maeUsd,
        intervalCoverage: f.holdout.intervalCoverage,
      },
    };
  }
}
