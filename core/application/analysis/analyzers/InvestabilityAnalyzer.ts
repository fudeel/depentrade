import type { Company } from "@/core/domain/company/Company";
import { Criticality } from "@/core/domain/dependency/Criticality";
import type { DependencyTree } from "@/core/domain/tree/DependencyTree";
import type { AnalysisFinding, AnalysisReport, AnalyzerDescription, DependencyTreeAnalyzer } from "../AnalysisReport";

type Bucket = "us-listed" | "foreign-only" | "unlisted";

const LABELS: Readonly<Record<Bucket, string>> = {
  "us-listed": "US-listed",
  "foreign-only": "Foreign only",
  unlisted: "Private",
};

/** How the suppliers in the chain can (or cannot) be held in a portfolio. */
export class InvestabilityAnalyzer implements DependencyTreeAnalyzer {
  readonly id = "investability";

  describe(): AnalyzerDescription {
    return {
      analyzerId: this.id,
      title: "Investability",
      question: "How much of the chain can you actually own?",
      methodology:
        "Unique suppliers by where their shares trade. US-listed means any listing — ordinary shares or ADRs — on Nasdaq or NYSE. Foreign only needs access to another exchange. Private companies cannot be bought directly; a private company with a critical dependency is flagged.",
    };
  }

  analyze(tree: DependencyTree): AnalysisReport {
    const suppliers = tree.suppliers();
    const buckets: Record<Bucket, Company[]> = { "us-listed": [], "foreign-only": [], unlisted: [] };
    for (const supplier of suppliers) {
      buckets[this.bucketOf(supplier)].push(supplier);
    }

    const criticalUnlisted = buckets.unlisted.some((company) =>
      tree.dependenciesOn(company.id).some((d) => d.criticality === Criticality.CRITICAL),
    );

    const findings: AnalysisFinding[] = (Object.keys(buckets) as Bucket[])
      .filter((bucket) => buckets[bucket].length > 0)
      .map((bucket) => ({
        key: bucket,
        label: LABELS[bucket],
        detail:
          bucket === "foreign-only"
            ? [...new Set(buckets[bucket].map((c) => c.primaryListing!.exchange.displayCode))].join(" · ")
            : "",
        severity: bucket === "unlisted" && criticalUnlisted ? "watch" : "info",
        metric: { value: buckets[bucket].length, total: suppliers.length },
        companies: buckets[bucket].map(({ id, name }) => ({ id, name })),
      }));

    return { ...this.describe(), findings };
  }

  private bucketOf(company: Company): Bucket {
    if (!company.isListed) return "unlisted";
    return company.usListing ? "us-listed" : "foreign-only";
  }
}
