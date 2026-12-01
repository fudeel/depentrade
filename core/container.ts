import { DependencyAnalysisService } from "./application/analysis/DependencyAnalysisService";
import { CountryExposureAnalyzer } from "./application/analysis/analyzers/CountryExposureAnalyzer";
import { InvestabilityAnalyzer } from "./application/analysis/analyzers/InvestabilityAnalyzer";
import { OfficialSectorFootprintAnalyzer } from "./application/analysis/analyzers/OfficialSectorFootprintAnalyzer";
import { SingleSourceChokepointAnalyzer } from "./application/analysis/analyzers/SingleSourceChokepointAnalyzer";
import { SupplyGraphLoader } from "./application/graph/SupplyGraphLoader";
import type { PriceForecastService } from "./application/ports/PriceForecastService";
import { GetDependencyChain } from "./application/use-cases/GetDependencyChain";
import { GetMethodology } from "./application/use-cases/GetMethodology";
import { GetPriceForecast } from "./application/use-cases/GetPriceForecast";
import { ListCoveredCompanies } from "./application/use-cases/ListCoveredCompanies";
import { ImpactPropagator } from "./domain/impact/ImpactPropagator";
import { CriticalityWeightedPolicy } from "./domain/impact/TransmissionPolicy";
import { DependencyTreeBuilder } from "./domain/tree/DependencyTreeBuilder";
import { InMemoryCatalog } from "./infrastructure/InMemoryCatalog";
import { CachingPriceForecastService } from "./infrastructure/forecast/CachingPriceForecastService";
import { HttpPriceForecastService } from "./infrastructure/forecast/HttpPriceForecastService";
import { seedDataset } from "./infrastructure/seed";
import type { Dataset } from "./infrastructure/seed/records";

/** Default address of `cargo run -- serve` in depentrade_ml. */
export const DEFAULT_FORECAST_SERVICE_URL = "http://127.0.0.1:8787";

/**
 * Server-only settings for the depentrade_ml forecast service:
 * DEPENTRADE_ML_URL (origin), DEPENTRADE_ML_TOKEN (bearer credential) and
 * DEPENTRADE_ML_TIMEOUT_MS (per-attempt budget, default 5000).
 */
export function createForecastService(env: Readonly<Record<string, string | undefined>> = process.env): PriceForecastService {
  const timeoutMs = Number(env.DEPENTRADE_ML_TIMEOUT_MS);
  return new CachingPriceForecastService(
    new HttpPriceForecastService({
      baseUrl: env.DEPENTRADE_ML_URL || DEFAULT_FORECAST_SERVICE_URL,
      token: env.DEPENTRADE_ML_TOKEN,
      timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : undefined,
    }),
  );
}

/**
 * Composition root: the only place that knows concrete implementations.
 * Everything else depends on abstractions (ports, analyzer and policy interfaces).
 */
export function createApplication(dataset: Dataset = seedDataset, forecasts?: PriceForecastService) {
  const catalog = InMemoryCatalog.fromDataset(dataset);
  const loader = new SupplyGraphLoader(catalog.companies, catalog.capabilities, catalog.dependencies);
  const policy = new CriticalityWeightedPolicy();
  const analysis = new DependencyAnalysisService([
    new SingleSourceChokepointAnalyzer(),
    new OfficialSectorFootprintAnalyzer(),
    new CountryExposureAnalyzer(),
    new InvestabilityAnalyzer(),
  ]);

  return {
    getDependencyChain: new GetDependencyChain(loader, new DependencyTreeBuilder(), new ImpactPropagator(policy), analysis, catalog.coverage),
    listCoveredCompanies: new ListCoveredCompanies(catalog.coverage, catalog.companies),
    getMethodology: new GetMethodology(catalog.capabilities, analysis, () => policy.describe()),
    getPriceForecast: new GetPriceForecast(forecasts ?? createForecastService()),
  } as const;
}

export type Application = ReturnType<typeof createApplication>;

let application: Application | undefined;

/** Lazily created, process-wide application instance for the Next.js server. */
export function getApplication(): Application {
  application ??= createApplication();
  return application;
}
