import { DependencyAnalysisService } from "./application/analysis/DependencyAnalysisService";
import { CountryExposureAnalyzer } from "./application/analysis/analyzers/CountryExposureAnalyzer";
import { InvestabilityAnalyzer } from "./application/analysis/analyzers/InvestabilityAnalyzer";
import { OfficialSectorFootprintAnalyzer } from "./application/analysis/analyzers/OfficialSectorFootprintAnalyzer";
import { SingleSourceChokepointAnalyzer } from "./application/analysis/analyzers/SingleSourceChokepointAnalyzer";
import { SupplyGraphLoader } from "./application/graph/SupplyGraphLoader";
import { GetDependencyChain } from "./application/use-cases/GetDependencyChain";
import { GetMethodology } from "./application/use-cases/GetMethodology";
import { ListCoveredCompanies } from "./application/use-cases/ListCoveredCompanies";
import { ImpactPropagator } from "./domain/impact/ImpactPropagator";
import { CriticalityWeightedPolicy } from "./domain/impact/TransmissionPolicy";
import { DependencyTreeBuilder } from "./domain/tree/DependencyTreeBuilder";
import { InMemoryCatalog } from "./infrastructure/InMemoryCatalog";
import { seedDataset } from "./infrastructure/seed";
import type { Dataset } from "./infrastructure/seed/records";

/**
 * Composition root: the only place that knows concrete implementations.
 * Everything else depends on abstractions (ports, analyzer and policy interfaces).
 */
export function createApplication(dataset: Dataset = seedDataset) {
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
  } as const;
}

export type Application = ReturnType<typeof createApplication>;

let application: Application | undefined;

/** Lazily created, process-wide application instance for the Next.js server. */
export function getApplication(): Application {
  application ??= createApplication();
  return application;
}
