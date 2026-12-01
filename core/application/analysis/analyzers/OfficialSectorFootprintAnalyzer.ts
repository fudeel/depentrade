import { GicsClassification } from "@/core/domain/classification/GicsClassification";
import type { Company } from "@/core/domain/company/Company";
import type { DependencyTree } from "@/core/domain/tree/DependencyTree";
import type { AnalysisFinding, AnalysisReport, AnalyzerDescription, DependencyTreeAnalyzer } from "../AnalysisReport";

const UNCLASSIFIED = "Not classified";

/**
 * Groups suppliers by the sector they are officially registered under.
 * Suppliers outside the root's own sector are the ones a sector screen misses.
 */
export class OfficialSectorFootprintAnalyzer implements DependencyTreeAnalyzer {
  readonly id = "official-sector-footprint";

  constructor(private readonly scheme: string = GicsClassification.SCHEME) {}

  describe(): AnalyzerDescription {
    return {
      analyzerId: this.id,
      title: "Official sectors",
      question: "Which official sectors does this chain actually span?",
      methodology: `Unique suppliers grouped by ${this.scheme} sector — the section a company is officially registered in, not the role it plays in the chain. Sectors other than the root company's own are flagged: a sector-based screen or ETF would miss them.`,
    };
  }

  analyze(tree: DependencyTree): AnalysisReport {
    const suppliers = tree.suppliers();
    const rootSector = tree.root.company.classification(this.scheme)?.sector;
    const bySector = new Map<string, Company[]>();
    for (const supplier of suppliers) {
      const sector = supplier.classification(this.scheme)?.sector ?? UNCLASSIFIED;
      bySector.set(sector, [...(bySector.get(sector) ?? []), supplier]);
    }

    const findings: AnalysisFinding[] = [...bySector.entries()]
      .sort(([a, listA], [b, listB]) => Number(a === UNCLASSIFIED) - Number(b === UNCLASSIFIED) || listB.length - listA.length)
      .map(([sector, companies]) => {
        const outside = sector !== UNCLASSIFIED && rootSector !== undefined && sector !== rootSector;
        const labels = [
          ...new Set(companies.map((c) => c.classification(this.scheme)?.label).filter((l): l is string => l !== undefined)),
        ];
        return {
          key: sector,
          label: sector,
          detail: outside ? labels.join(" · ") : "",
          severity: outside ? "watch" : "info",
          metric: { value: companies.length, total: suppliers.length },
          companies: companies.map(({ id, name }) => ({ id, name })),
        };
      });

    return { ...this.describe(), findings };
  }
}
