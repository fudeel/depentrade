import type { Capability } from "@/core/domain/capability/Capability";
import type { CriticalityWeightedPolicyConfig } from "@/core/domain/impact/TransmissionPolicy";
import type { AnalyzerDescription } from "../analysis/AnalysisReport";
import type { DependencyAnalysisService } from "../analysis/DependencyAnalysisService";
import type { CapabilityRepository } from "../ports/CapabilityRepository";

export interface Methodology {
  readonly capabilities: readonly Capability[];
  readonly analyzers: readonly AnalyzerDescription[];
  readonly impactModel: CriticalityWeightedPolicyConfig;
}

/** Everything the Guide explains, read from the live configuration so docs never drift from code. */
export class GetMethodology {
  constructor(
    private readonly capabilities: CapabilityRepository,
    private readonly analysis: DependencyAnalysisService,
    private readonly impactModel: () => CriticalityWeightedPolicyConfig,
  ) {}

  async execute(): Promise<Methodology> {
    return {
      capabilities: await this.capabilities.findAll(),
      analyzers: this.analysis.describe(),
      impactModel: this.impactModel(),
    };
  }
}
