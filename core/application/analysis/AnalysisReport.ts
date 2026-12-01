import type { DependencyTree } from "@/core/domain/tree/DependencyTree";

export type FindingSeverity = "info" | "watch" | "risk";

export interface CompanyReference {
  readonly id: string;
  readonly name: string;
}

/** A count out of a total, e.g. "9 of 40 suppliers". */
export interface AnalysisMetric {
  readonly value: number;
  readonly total: number;
}

export interface AnalysisFinding {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  readonly severity: FindingSeverity;
  readonly metric?: AnalysisMetric;
  /** The company the finding is about, when there is one (e.g. the chokepoint supplier). */
  readonly subject?: CompanyReference;
  /** Other companies involved (e.g. the dependents relying on that chokepoint). */
  readonly companies: readonly CompanyReference[];
}

/** What an analyzer does, independent of any tree — used by the Guide. */
export interface AnalyzerDescription {
  readonly analyzerId: string;
  /** Short title (one or two words). */
  readonly title: string;
  /** The question this analysis answers for an investor. */
  readonly question: string;
  readonly methodology: string;
}

/**
 * Uniform, serializable output of every analyzer, so the UI can render any
 * analysis without knowing which analyzer produced it.
 */
export interface AnalysisReport extends AnalyzerDescription {
  readonly findings: readonly AnalysisFinding[];
}

/** Strategy interface: add an analysis by implementing this, no other code changes. */
export interface DependencyTreeAnalyzer {
  readonly id: string;
  describe(): AnalyzerDescription;
  analyze(tree: DependencyTree): AnalysisReport;
}
