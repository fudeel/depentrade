import { IndustryClassificationFactory } from "@/core/domain/classification/IndustryClassificationFactory";
import { DatasetMapper } from "./mapping/DatasetMapper";
import {
  InMemoryCapabilityRepository,
  InMemoryCompanyRepository,
  InMemoryCoverageRepository,
  InMemoryDependencyRepository,
} from "./repositories/InMemoryRepositories";
import { DatasetValidator } from "./seed/DatasetValidator";
import type { Dataset } from "./seed/records";

/** Validates a dataset once and exposes it through the repository ports. */
export class InMemoryCatalog {
  private constructor(
    readonly companies: InMemoryCompanyRepository,
    readonly capabilities: InMemoryCapabilityRepository,
    readonly dependencies: InMemoryDependencyRepository,
    readonly coverage: InMemoryCoverageRepository,
  ) {}

  static fromDataset(
    dataset: Dataset,
    validator = new DatasetValidator(),
    mapper = new DatasetMapper(IndustryClassificationFactory.withDefaultSchemes()),
  ): InMemoryCatalog {
    validator.assertValid(dataset);
    return new InMemoryCatalog(
      new InMemoryCompanyRepository(dataset.companies.map((r) => mapper.toCompany(r))),
      new InMemoryCapabilityRepository(dataset.capabilities.map((r) => mapper.toCapability(r))),
      new InMemoryDependencyRepository(dataset.dependencies.map((r) => mapper.toDependency(r))),
      new InMemoryCoverageRepository(dataset.coverage.map((r) => mapper.toCoverage(r))),
    );
  }
}
