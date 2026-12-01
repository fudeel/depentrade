import type { CoverageEntry } from "@/core/domain/coverage/CoverageEntry";
import type { ImpactAssessment, ImpactPropagator } from "@/core/domain/impact/ImpactPropagator";
import type { DependencyTree } from "@/core/domain/tree/DependencyTree";
import type { DependencyTreeBuilder } from "@/core/domain/tree/DependencyTreeBuilder";
import type { AnalysisReport } from "../analysis/AnalysisReport";
import type { DependencyAnalysisService } from "../analysis/DependencyAnalysisService";
import type { SupplyGraphLoader } from "../graph/SupplyGraphLoader";
import type { CoverageRepository } from "../ports/CoverageRepository";

export interface DependencyChain {
  readonly tree: DependencyTree;
  readonly impact: ImpactAssessment;
  readonly reports: readonly AnalysisReport[];
  readonly coverage: CoverageEntry | undefined;
}

export interface GetDependencyChainInput {
  readonly companyId: string;
  readonly maxDepth?: number;
}

/** Builds a company's dependency tree, propagates supplier shocks and runs every analysis. */
export class GetDependencyChain {
  static readonly DEFAULT_MAX_DEPTH = 4;

  constructor(
    private readonly loader: SupplyGraphLoader,
    private readonly builder: DependencyTreeBuilder,
    private readonly propagator: ImpactPropagator,
    private readonly analysis: DependencyAnalysisService,
    private readonly coverage: CoverageRepository,
  ) {}

  async execute({ companyId, maxDepth = GetDependencyChain.DEFAULT_MAX_DEPTH }: GetDependencyChainInput): Promise<DependencyChain> {
    const graph = await this.loader.load(companyId, maxDepth);
    const tree = this.builder.build(graph, companyId, { maxDepth });
    return {
      tree,
      impact: this.propagator.assess(graph, tree),
      reports: this.analysis.analyze(tree),
      coverage: await this.coverage.findByCompanyId(companyId),
    };
  }
}
