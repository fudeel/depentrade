import type { Capability } from "@/core/domain/capability/Capability";
import type { Company } from "@/core/domain/company/Company";
import { Criticality } from "@/core/domain/dependency/Criticality";
import type { DependencyTree } from "@/core/domain/tree/DependencyTree";
import type { AnalysisFinding, AnalysisReport, AnalyzerDescription, DependencyTreeAnalyzer } from "../AnalysisReport";

interface Chokepoint {
  readonly capability: Capability;
  readonly supplier: Company;
  readonly dependents: Company[];
  criticality: Criticality;
}

/**
 * Finds capabilities where a company in the chain has only one known
 * supplier, and groups them by supplier so a single chokepoint that feeds
 * several companies (e.g. ASML's EUV scanners) is reported once.
 */
export class SingleSourceChokepointAnalyzer implements DependencyTreeAnalyzer {
  readonly id = "single-source-chokepoints";

  constructor(private readonly minimumCriticality: Criticality = Criticality.HIGH) {}

  describe(): AnalyzerDescription {
    return {
      analyzerId: this.id,
      title: "Chokepoints",
      question: "Where does the chain hinge on one company?",
      methodology: `Capabilities with exactly one recorded supplier and criticality ${this.minimumCriticality.label} or higher, grouped by supplier. Based on recorded suppliers only — a missing alternative is not proof that none exists.`,
    };
  }

  analyze(tree: DependencyTree): AnalysisReport {
    const chokepoints = new Map<string, Chokepoint>();

    for (const node of tree.expandedNodes()) {
      for (const branch of node.branches) {
        if (!branch.isSingleSourced) continue;
        const [supplierNode] = branch.nodes;
        const criticality = supplierNode.incoming!.criticality;
        if (!criticality.isAtLeast(this.minimumCriticality)) continue;

        const key = `${branch.capability.id}:${supplierNode.company.id}`;
        const existing = chokepoints.get(key);
        if (existing) {
          existing.dependents.push(node.company);
          existing.criticality = Criticality.max(existing.criticality, criticality);
        } else {
          chokepoints.set(key, { capability: branch.capability, supplier: supplierNode.company, dependents: [node.company], criticality });
        }
      }
    }

    const findings: AnalysisFinding[] = [...chokepoints.entries()]
      .sort(([, a], [, b]) => Criticality.mostSevereFirst(a.criticality, b.criticality) || b.dependents.length - a.dependents.length)
      .map(([key, { capability, supplier, dependents, criticality }]) => ({
        key,
        label: supplier.name,
        detail: capability.name,
        severity: criticality === Criticality.CRITICAL ? "risk" : "watch",
        subject: { id: supplier.id, name: supplier.name },
        companies: dependents.map(({ id, name }) => ({ id, name })),
      }));

    return { ...this.describe(), findings };
  }
}
