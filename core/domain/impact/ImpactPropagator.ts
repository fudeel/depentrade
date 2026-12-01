import type { SupplyGraph } from "../graph/SupplyGraph";
import type { DependencyTree } from "../tree/DependencyTree";
import type { ImpactDirection, TransmissionPolicy } from "./TransmissionPolicy";

/** How strongly every downstream company feels a unit shock at one source company. */
export class ImpactProfile {
  constructor(
    readonly sourceId: string,
    readonly direction: ImpactDirection,
    private readonly sensitivities: ReadonlyMap<string, number>,
  ) {}

  /** Fraction (0..1) of the source's shock felt by `companyId`; 1 for the source itself. */
  sensitivityOf(companyId: string): number {
    if (companyId === this.sourceId) return 1;
    return this.sensitivities.get(companyId) ?? 0;
  }

  /** Affected companies (excluding the source) and their sensitivity. */
  entries(): ReadonlyArray<readonly [string, number]> {
    return [...this.sensitivities.entries()];
  }
}

export interface SupplierImpact {
  readonly supplierId: string;
  readonly downside: ImpactProfile;
  readonly upside: ImpactProfile;
}

/** Downside and upside profiles for every supplier in a dependency tree. */
export class ImpactAssessment {
  constructor(
    readonly rootId: string,
    private readonly bySupplier: ReadonlyMap<string, SupplierImpact>,
  ) {}

  of(supplierId: string): SupplierImpact | undefined {
    return this.bySupplier.get(supplierId);
  }

  /** Suppliers ordered by how hard a full outage would hit the root. */
  ranked(): readonly SupplierImpact[] {
    return [...this.bySupplier.values()].sort(
      (a, b) => b.downside.sensitivityOf(this.rootId) - a.downside.sensitivityOf(this.rootId),
    );
  }
}

/**
 * Propagates a shock from a supplier towards everyone who depends on it.
 *
 * Several paths reaching the same company are combined as independent channels
 * ("noisy-OR"): felt = 1 − Π(1 − coefficient × upstream × damping), which keeps
 * every value within 0..1. Cycles are cut (treated as no extra effect).
 */
export class ImpactPropagator {
  constructor(private readonly policy: TransmissionPolicy) {}

  profile(graph: SupplyGraph, sourceId: string, direction: ImpactDirection): ImpactProfile {
    const downstream = this.downstreamOf(graph, sourceId);
    const memo = new Map<string, number>();
    const visiting = new Set<string>();

    const felt = (companyId: string): number => {
      if (companyId === sourceId) return 1;
      const cached = memo.get(companyId);
      if (cached !== undefined) return cached;
      if (visiting.has(companyId)) return 0;
      visiting.add(companyId);

      const suppliers = graph.suppliersOf(companyId);
      let unaffected = 1;
      for (const edge of suppliers) {
        if (!downstream.has(edge.supplierId)) continue;
        const upstream = felt(edge.supplierId);
        if (upstream === 0) continue;
        const siblings = suppliers.filter((s) => s.capabilityId === edge.capabilityId);
        const coefficient = this.policy.edgeCoefficient(edge, siblings, graph.capability(edge.capabilityId), direction);
        const damping = edge.supplierId === sourceId ? 1 : this.policy.hopDamping;
        unaffected *= 1 - coefficient * upstream * damping;
      }

      visiting.delete(companyId);
      const result = 1 - unaffected;
      memo.set(companyId, result);
      return result;
    };

    const sensitivities = new Map<string, number>();
    for (const companyId of downstream) {
      if (companyId === sourceId) continue;
      const value = felt(companyId);
      if (value > 0) sensitivities.set(companyId, value);
    }
    return new ImpactProfile(sourceId, direction, sensitivities);
  }

  /** Profiles every supplier of the tree, in both directions. */
  assess(graph: SupplyGraph, tree: DependencyTree): ImpactAssessment {
    const bySupplier = new Map<string, SupplierImpact>();
    for (const supplier of tree.suppliers()) {
      bySupplier.set(supplier.id, {
        supplierId: supplier.id,
        downside: this.profile(graph, supplier.id, "downside"),
        upside: this.profile(graph, supplier.id, "upside"),
      });
    }
    return new ImpactAssessment(tree.root.company.id, bySupplier);
  }

  /** The source plus every company that depends on it, directly or indirectly. */
  private downstreamOf(graph: SupplyGraph, sourceId: string): ReadonlySet<string> {
    const reached = new Set<string>([sourceId]);
    const queue = [sourceId];
    while (queue.length > 0) {
      for (const edge of graph.dependentsOf(queue.shift()!)) {
        if (!reached.has(edge.dependentId)) {
          reached.add(edge.dependentId);
          queue.push(edge.dependentId);
        }
      }
    }
    return reached;
  }
}
