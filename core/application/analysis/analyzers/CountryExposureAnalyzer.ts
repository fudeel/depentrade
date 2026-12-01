import type { Company } from "@/core/domain/company/Company";
import { Criticality } from "@/core/domain/dependency/Criticality";
import type { DependencyTree } from "@/core/domain/tree/DependencyTree";
import type { AnalysisFinding, AnalysisReport, AnalyzerDescription, DependencyTreeAnalyzer } from "../AnalysisReport";

/** Where the suppliers in the chain are headquartered. */
export class CountryExposureAnalyzer implements DependencyTreeAnalyzer {
  readonly id = "country-exposure";

  /** Share of suppliers above which a country is flagged as a concentration. */
  constructor(private readonly concentrationThreshold = 0.25) {}

  describe(): AnalyzerDescription {
    return {
      analyzerId: this.id,
      title: "Countries",
      question: "Which geographies does the chain run through?",
      methodology: `Unique suppliers by headquarters country. Countries holding more than ${Math.round(this.concentrationThreshold * 100)}% of suppliers are flagged. Manufacturing sites can differ from headquarters.`,
    };
  }

  analyze(tree: DependencyTree): AnalysisReport {
    const suppliers = tree.suppliers();
    const byCountry = new Map<string, Company[]>();
    for (const supplier of suppliers) {
      byCountry.set(supplier.country.code, [...(byCountry.get(supplier.country.code) ?? []), supplier]);
    }

    const isCritical = (company: Company) =>
      tree.dependenciesOn(company.id).some((dependency) => dependency.criticality === Criticality.CRITICAL);

    const findings: AnalysisFinding[] = [...byCountry.entries()]
      .sort(([, a], [, b]) => b.length - a.length)
      .map(([code, companies]) => {
        const critical = companies.filter(isCritical).length;
        return {
          key: code,
          label: companies[0].country.name,
          detail: critical > 0 ? `${critical} critical` : "",
          severity: companies.length / suppliers.length >= this.concentrationThreshold ? "watch" : "info",
          metric: { value: companies.length, total: suppliers.length },
          companies: companies.map(({ id, name }) => ({ id, name })),
        };
      });

    return { ...this.describe(), findings };
  }
}
