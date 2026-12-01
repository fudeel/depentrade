import type { Capability } from "../capability/Capability";
import type { Company } from "../company/Company";
import type { Dependency } from "../dependency/Dependency";
import { invariant } from "../shared/errors";

/**
 * Immutable, referentially-consistent snapshot of companies and the
 * dependencies between them. Every edge points at known companies and a
 * known capability, so consumers never deal with dangling references.
 */
export class SupplyGraph {
  private readonly companies: ReadonlyMap<string, Company>;
  private readonly capabilities: ReadonlyMap<string, Capability>;
  private readonly suppliersByDependent: ReadonlyMap<string, readonly Dependency[]>;
  private readonly dependentsBySupplier: ReadonlyMap<string, readonly Dependency[]>;

  constructor(companies: Iterable<Company>, capabilities: Iterable<Capability>, dependencies: Iterable<Dependency>) {
    this.companies = new Map([...companies].map((c) => [c.id, c]));
    this.capabilities = new Map([...capabilities].map((c) => [c.id, c]));

    const grouped = new Map<string, Dependency[]>();
    const reverse = new Map<string, Dependency[]>();
    const seen = new Set<string>();
    for (const dependency of dependencies) {
      invariant(!seen.has(dependency.id), `Duplicate dependency "${dependency.id}"`);
      invariant(this.companies.has(dependency.dependentId), `Dependency "${dependency.id}" has unknown dependent`);
      invariant(this.companies.has(dependency.supplierId), `Dependency "${dependency.id}" has unknown supplier`);
      invariant(this.capabilities.has(dependency.capabilityId), `Dependency "${dependency.id}" has unknown capability`);
      seen.add(dependency.id);
      grouped.set(dependency.dependentId, [...(grouped.get(dependency.dependentId) ?? []), dependency]);
      reverse.set(dependency.supplierId, [...(reverse.get(dependency.supplierId) ?? []), dependency]);
    }
    this.suppliersByDependent = grouped;
    this.dependentsBySupplier = reverse;
  }

  hasCompany(id: string): boolean {
    return this.companies.has(id);
  }

  company(id: string): Company {
    const company = this.companies.get(id);
    invariant(company, `Company "${id}" is not part of this graph`);
    return company;
  }

  capability(id: string): Capability {
    const capability = this.capabilities.get(id);
    invariant(capability, `Capability "${id}" is not part of this graph`);
    return capability;
  }

  suppliersOf(companyId: string): readonly Dependency[] {
    return this.suppliersByDependent.get(companyId) ?? [];
  }

  /** Companies that depend directly on `companyId`. */
  dependentsOf(companyId: string): readonly Dependency[] {
    return this.dependentsBySupplier.get(companyId) ?? [];
  }

  /** Shortest number of supplier hops from `rootId` to every reachable company (breadth-first). */
  distancesFrom(rootId: string): ReadonlyMap<string, number> {
    invariant(this.companies.has(rootId), `Company "${rootId}" is not part of this graph`);
    const distances = new Map<string, number>([[rootId, 0]]);
    const queue: string[] = [rootId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const nextDistance = distances.get(current)! + 1;
      for (const dependency of this.suppliersOf(current)) {
        if (!distances.has(dependency.supplierId)) {
          distances.set(dependency.supplierId, nextDistance);
          queue.push(dependency.supplierId);
        }
      }
    }
    return distances;
  }
}
