import type { Capability } from "../capability/Capability";
import { Criticality } from "../dependency/Criticality";
import type { Dependency } from "../dependency/Dependency";
import type { SupplyGraph } from "../graph/SupplyGraph";
import { invariant } from "../shared/errors";
import { CapabilityBranch, CompanyNode, type NodeExpansion } from "./CompanyNode";
import { DependencyTree } from "./DependencyTree";

export interface TreeBuildOptions {
  /** Number of supplier hops to expand below the root (0 = root only). */
  readonly maxDepth: number;
}

/**
 * Turns a supply graph into a readable tree.
 *
 * The graph is a DAG in practice (ASML supplies TSMC, Samsung, SK hynix and
 * Micron), so naive expansion would repeat whole sub-trees. Each company is
 * therefore expanded exactly once, at its shallowest depth; other occurrences
 * become references. Cycles are detected and never expanded.
 */
export class DependencyTreeBuilder {
  build(graph: SupplyGraph, rootId: string, options: TreeBuildOptions): DependencyTree {
    invariant(Number.isInteger(options.maxDepth) && options.maxDepth >= 0, "maxDepth must be a non-negative integer");
    const session = new BuildSession(graph, graph.distancesFrom(rootId), options.maxDepth);
    return new DependencyTree(session.visit(rootId, 0, undefined, new Set()), options.maxDepth);
  }
}

/** Mutable state for a single build, kept out of the (stateless, reusable) builder. */
class BuildSession {
  private readonly expanded = new Set<string>();

  constructor(
    private readonly graph: SupplyGraph,
    private readonly shallowestDepth: ReadonlyMap<string, number>,
    private readonly maxDepth: number,
  ) {}

  visit(companyId: string, depth: number, incoming: Dependency | undefined, ancestors: ReadonlySet<string>): CompanyNode {
    const company = this.graph.company(companyId);
    const suppliers = this.graph.suppliersOf(companyId);
    const expansion = this.decideExpansion(companyId, depth, suppliers.length, ancestors);

    if (expansion !== "expanded") {
      return new CompanyNode(company, depth, expansion, incoming);
    }

    this.expanded.add(companyId);
    const path = new Set(ancestors).add(companyId);
    const branches = this.groupByCapability(suppliers).map(
      ({ capability, dependencies }) =>
        new CapabilityBranch(
          capability,
          dependencies.map((dependency) => this.visit(dependency.supplierId, depth + 1, dependency, path)),
        ),
    );
    return new CompanyNode(company, depth, "expanded", incoming, branches);
  }

  private decideExpansion(companyId: string, depth: number, supplierCount: number, ancestors: ReadonlySet<string>): NodeExpansion {
    if (ancestors.has(companyId)) return "cycle";
    if (supplierCount === 0) return "leaf";
    if (this.expanded.has(companyId) || this.shallowestDepth.get(companyId)! < depth) return "reference";
    if (depth >= this.maxDepth) return "truncated";
    return "expanded";
  }

  /** Branches ordered by capability domain, then by how critical the capability is. */
  private groupByCapability(dependencies: readonly Dependency[]): Array<{ capability: Capability; dependencies: Dependency[] }> {
    const groups = new Map<string, Dependency[]>();
    for (const dependency of dependencies) {
      const list = groups.get(dependency.capabilityId) ?? [];
      list.push(dependency);
      groups.set(dependency.capabilityId, list);
    }

    return [...groups.entries()]
      .map(([capabilityId, list]) => ({
        capability: this.graph.capability(capabilityId),
        dependencies: [...list].sort((a, b) => this.compareSuppliers(a, b)),
        criticality: list.reduce((max, d) => Criticality.max(max, d.criticality), Criticality.LOW),
      }))
      .sort(
        (a, b) =>
          a.capability.domain.order - b.capability.domain.order ||
          Criticality.mostSevereFirst(a.criticality, b.criticality) ||
          a.capability.name.localeCompare(b.capability.name),
      )
      .map(({ capability, dependencies: sorted }) => ({ capability, dependencies: sorted }));
  }

  /** Most critical first, then strongest evidence, then alphabetical. */
  private compareSuppliers(a: Dependency, b: Dependency): number {
    return (
      Criticality.mostSevereFirst(a.criticality, b.criticality) ||
      b.evidence.level.rank - a.evidence.level.rank ||
      this.graph.company(a.supplierId).name.localeCompare(this.graph.company(b.supplierId).name)
    );
  }
}
