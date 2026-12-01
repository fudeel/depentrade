import type { Company } from "@/core/domain/company/Company";
import type { Dependency } from "@/core/domain/dependency/Dependency";
import { SupplyGraph } from "@/core/domain/graph/SupplyGraph";
import { CompanyNotFoundError, DataIntegrityError } from "../errors";
import type { CapabilityRepository } from "../ports/CapabilityRepository";
import type { CompanyRepository } from "../ports/CompanyRepository";
import type { DependencyRepository } from "../ports/DependencyRepository";

/**
 * Loads the part of the supply graph reachable from a root company,
 * ring by ring, through the repository ports only.
 */
export class SupplyGraphLoader {
  constructor(
    private readonly companies: CompanyRepository,
    private readonly capabilities: CapabilityRepository,
    private readonly dependencies: DependencyRepository,
  ) {}

  /**
   * Loads edges for every company within `maxDepth` hops, and the companies
   * one ring further out, so the tree builder can tell a true leaf from a
   * company whose suppliers were cut off by the depth limit.
   */
  async load(rootId: string, maxDepth: number): Promise<SupplyGraph> {
    const root = await this.companies.findById(rootId);
    if (!root) {
      throw new CompanyNotFoundError(rootId);
    }

    const companies = new Map<string, Company>([[root.id, root]]);
    const edges: Dependency[] = [];
    let frontier: string[] = [root.id];

    for (let depth = 0; depth <= maxDepth && frontier.length > 0; depth++) {
      const supplierLists = await Promise.all(frontier.map((id) => this.dependencies.findSuppliersOf(id)));
      const discovered = new Set<string>();
      for (const dependency of supplierLists.flat()) {
        edges.push(dependency);
        if (!companies.has(dependency.supplierId)) {
          discovered.add(dependency.supplierId);
        }
      }

      const loaded = await this.companies.findManyByIds([...discovered]);
      if (loaded.length !== discovered.size) {
        const missing = [...discovered].filter((id) => !loaded.some((c) => c.id === id));
        throw new DataIntegrityError(`Suppliers without a company record: ${missing.join(", ")}`);
      }
      for (const company of loaded) {
        companies.set(company.id, company);
      }
      frontier = loaded.map((company) => company.id);
    }

    return new SupplyGraph(companies.values(), await this.capabilities.findAll(), edges);
  }
}
