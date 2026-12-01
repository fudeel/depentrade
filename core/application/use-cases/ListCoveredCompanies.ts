import type { Company } from "@/core/domain/company/Company";
import type { CoverageEntry } from "@/core/domain/coverage/CoverageEntry";
import { DataIntegrityError } from "../errors";
import type { CompanyRepository } from "../ports/CompanyRepository";
import type { CoverageRepository } from "../ports/CoverageRepository";

export interface CoveredCompany {
  readonly company: Company;
  readonly coverage: CoverageEntry;
}

/** Companies whose dependency chain has been researched and can be explored as a root. */
export class ListCoveredCompanies {
  constructor(
    private readonly coverage: CoverageRepository,
    private readonly companies: CompanyRepository,
  ) {}

  async execute(): Promise<readonly CoveredCompany[]> {
    const entries = await this.coverage.findAll();
    const companies = await this.companies.findManyByIds(entries.map((entry) => entry.companyId));
    return entries.map((coverage) => {
      const company = companies.find((c) => c.id === coverage.companyId);
      if (!company) {
        throw new DataIntegrityError(`Coverage entry points at unknown company "${coverage.companyId}"`);
      }
      return { company, coverage };
    });
  }
}
