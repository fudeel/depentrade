import type { CapabilityRepository } from "@/core/application/ports/CapabilityRepository";
import type { CompanyRepository } from "@/core/application/ports/CompanyRepository";
import type { CoverageRepository } from "@/core/application/ports/CoverageRepository";
import type { DependencyRepository } from "@/core/application/ports/DependencyRepository";
import type { Capability } from "@/core/domain/capability/Capability";
import type { Company } from "@/core/domain/company/Company";
import type { CoverageEntry } from "@/core/domain/coverage/CoverageEntry";
import type { Dependency } from "@/core/domain/dependency/Dependency";

/*
 * In-memory adapters for the repository ports. Swapping them for a database
 * or API adapter requires no change in the application or domain layers.
 */

export class InMemoryCompanyRepository implements CompanyRepository {
  private readonly byId: ReadonlyMap<string, Company>;

  constructor(companies: Iterable<Company>) {
    this.byId = new Map([...companies].map((c) => [c.id, c]));
  }

  async findById(id: string): Promise<Company | undefined> {
    return this.byId.get(id);
  }

  async findManyByIds(ids: readonly string[]): Promise<readonly Company[]> {
    return ids.flatMap((id) => this.byId.get(id) ?? []);
  }
}

export class InMemoryCapabilityRepository implements CapabilityRepository {
  constructor(private readonly capabilities: readonly Capability[]) {}

  async findAll(): Promise<readonly Capability[]> {
    return this.capabilities;
  }
}

export class InMemoryDependencyRepository implements DependencyRepository {
  private readonly byDependent: ReadonlyMap<string, readonly Dependency[]>;

  constructor(dependencies: Iterable<Dependency>) {
    const grouped = new Map<string, Dependency[]>();
    for (const dependency of dependencies) {
      grouped.set(dependency.dependentId, [...(grouped.get(dependency.dependentId) ?? []), dependency]);
    }
    this.byDependent = grouped;
  }

  async findSuppliersOf(companyId: string): Promise<readonly Dependency[]> {
    return this.byDependent.get(companyId) ?? [];
  }
}

export class InMemoryCoverageRepository implements CoverageRepository {
  constructor(private readonly entries: readonly CoverageEntry[]) {}

  async findAll(): Promise<readonly CoverageEntry[]> {
    return this.entries;
  }

  async findByCompanyId(companyId: string): Promise<CoverageEntry | undefined> {
    return this.entries.find((entry) => entry.companyId === companyId);
  }
}
