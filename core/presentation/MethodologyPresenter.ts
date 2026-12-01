import type { Methodology } from "@/core/application/use-cases/GetMethodology";
import { CapabilityDomain } from "@/core/domain/capability/CapabilityDomain";
import { Criticality } from "@/core/domain/dependency/Criticality";
import { EvidenceLevel } from "@/core/domain/dependency/Evidence";
import { toCapabilityView, toLevelView } from "./mappers";
import type { MethodologyView } from "./view-models";

export class MethodologyPresenter {
  present(methodology: Methodology): MethodologyView {
    return {
      domains: CapabilityDomain.all().map((d) => ({ id: d.id, label: d.label })),
      capabilities: [...methodology.capabilities]
        .sort((a, b) => a.domain.order - b.domain.order)
        .map((c) => toCapabilityView(c)),
      criticality: Criticality.all().map((c) => ({ ...toLevelView(c), weight: methodology.impactModel.weights[c.id] })),
      evidence: EvidenceLevel.all().map((e) => toLevelView(e)),
      analyzers: methodology.analyzers,
      impactModel: {
        hopDamping: methodology.impactModel.hopDamping,
        unconstrainedUpside: methodology.impactModel.unconstrainedUpside,
      },
    };
  }
}
