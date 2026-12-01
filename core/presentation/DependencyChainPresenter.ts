import type { DependencyChain } from "@/core/application/use-cases/GetDependencyChain";
import type { Capability } from "@/core/domain/capability/Capability";
import { CapabilityDomain } from "@/core/domain/capability/CapabilityDomain";
import { Criticality } from "@/core/domain/dependency/Criticality";
import type { Dependency } from "@/core/domain/dependency/Dependency";
import { EvidenceLevel } from "@/core/domain/dependency/Evidence";
import type { ImpactProfile } from "@/core/domain/impact/ImpactPropagator";
import type { DependencyTree } from "@/core/domain/tree/DependencyTree";
import { roundSensitivity, toCapabilityView, toCompanyView, toLevelView } from "./mappers";
import type { CapabilityView, CompanyView, DependencyChainView, ImpactProfileView, MapEdgeView, MapNodeView } from "./view-models";

/** Maps a domain `DependencyChain` to the serializable view model used by the UI. */
export class DependencyChainPresenter {
  present(chain: DependencyChain): DependencyChainView {
    const { tree, impact } = chain;
    const rootId = tree.root.company.id;
    const dependencies = tree.dependencies();
    const capabilities = this.capabilitiesOf(tree);

    return {
      rootId,
      companies: this.presentCompanies(tree),
      capabilities: Object.fromEntries([...capabilities.values()].map((c) => [c.id, toCapabilityView(c)])) as Record<
        string,
        CapabilityView
      >,
      domains: CapabilityDomain.all().map((d) => ({ id: d.id, label: d.label })),
      nodes: this.presentNodes(tree, capabilities),
      edges: dependencies.map((d) => this.presentEdge(d)),
      impact: Object.fromEntries(
        tree.suppliers().map((supplier) => {
          const profile = impact.of(supplier.id)!;
          return [supplier.id, { down: this.sensitivities(profile.downside), up: this.sensitivities(profile.upside) }];
        }),
      ) as Record<string, ImpactProfileView>,
      movers: impact.ranked().map((entry) => ({
        companyId: entry.supplierId,
        down: roundSensitivity(entry.downside.sensitivityOf(rootId)),
        up: roundSensitivity(entry.upside.sensitivityOf(rootId)),
      })),
      stats: {
        suppliers: tree.suppliers().length,
        dependencies: dependencies.length,
        capabilities: capabilities.size,
        countries: new Set(tree.suppliers().map((c) => c.country.code)).size,
        depth: tree.depth,
        disclosedDependencies: dependencies.filter((d) => d.evidence.level === EvidenceLevel.DISCLOSED).length,
      },
      reports: chain.reports,
      coverage: chain.coverage
        ? { status: chain.coverage.status, reviewedOn: chain.coverage.reviewedOn, scope: chain.coverage.scope }
        : null,
    };
  }

  private presentCompanies(tree: DependencyTree): Record<string, CompanyView> {
    return Object.fromEntries([tree.root.company, ...tree.suppliers()].map((company) => [company.id, toCompanyView(company)]));
  }

  private capabilitiesOf(tree: DependencyTree): ReadonlyMap<string, Capability> {
    const capabilities = new Map<string, Capability>();
    for (const node of tree.expandedNodes()) {
      for (const branch of node.branches) capabilities.set(branch.capability.id, branch.capability);
    }
    return capabilities;
  }

  /** Each company once, at its shallowest tier, coloured by its most important role. */
  private presentNodes(tree: DependencyTree, capabilities: ReadonlyMap<string, Capability>): MapNodeView[] {
    const tiers = new Map<string, number>();
    for (const node of tree.nodes()) {
      tiers.set(node.company.id, Math.min(tiers.get(node.company.id) ?? Infinity, node.depth));
    }

    return [...tiers.entries()].map(([companyId, tier]) => {
      const primary = [...tree.dependenciesOn(companyId)].sort(
        (a, b) =>
          Criticality.mostSevereFirst(a.criticality, b.criticality) ||
          capabilities.get(a.capabilityId)!.domain.order - capabilities.get(b.capabilityId)!.domain.order,
      )[0];
      return { companyId, tier, domainId: primary ? capabilities.get(primary.capabilityId)!.domain.id : null };
    });
  }

  private presentEdge(dependency: Dependency): MapEdgeView {
    return {
      id: dependency.id,
      dependentId: dependency.dependentId,
      supplierId: dependency.supplierId,
      capabilityId: dependency.capabilityId,
      criticality: toLevelView(dependency.criticality),
      evidence: { ...toLevelView(dependency.evidence.level), source: dependency.evidence.source },
      rationale: dependency.rationale,
    };
  }

  private sensitivities(profile: ImpactProfile): Record<string, number> {
    return Object.fromEntries(profile.entries().map(([id, value]) => [id, roundSensitivity(value)]));
  }
}
