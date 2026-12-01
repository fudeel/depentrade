import type { DependencyTree } from "@/core/domain/tree/DependencyTree";
import type { AnalysisReport, AnalyzerDescription, DependencyTreeAnalyzer } from "./AnalysisReport";

/** Runs a configurable set of analyzers over a dependency tree. */
export class DependencyAnalysisService {
  constructor(private readonly analyzers: readonly DependencyTreeAnalyzer[]) {
    const ids = analyzers.map((analyzer) => analyzer.id);
    if (new Set(ids).size !== ids.length) {
      throw new Error(`Analyzer ids must be unique, got: ${ids.join(", ")}`);
    }
  }

  analyze(tree: DependencyTree): readonly AnalysisReport[] {
    return this.analyzers.map((analyzer) => analyzer.analyze(tree));
  }

  describe(): readonly AnalyzerDescription[] {
    return this.analyzers.map((analyzer) => analyzer.describe());
  }
}
