import type { Capability } from "../capability/Capability";
import { Criticality } from "../dependency/Criticality";
import type { Dependency } from "../dependency/Dependency";
import { invariant } from "../shared/errors";

/** A disruption (supplier loses capacity) or an improvement (supplier gains capacity, gets cheaper, better). */
export type ImpactDirection = "downside" | "upside";

/** Decides how much of a supplier shock crosses one dependency edge. */
export interface TransmissionPolicy {
  /**
   * Fraction (0..1) of a shock at `edge.supplier` that reaches `edge.dependent`.
   * `siblings` are all suppliers of the same dependent for the same capability (including `edge`).
   */
  edgeCoefficient(edge: Dependency, siblings: readonly Dependency[], capability: Capability, direction: ImpactDirection): number;

  /** Multiplier for every hop after the first: inventories, installed tools and lead times soften distant shocks. */
  readonly hopDamping: number;
}

export interface CriticalityWeightedPolicyConfig {
  /** Weight per criticality id (0..1). */
  readonly weights: Readonly<Record<string, number>>;
  readonly hopDamping: number;
  /** Upside multiplier when the capability is not a current bottleneck for the dependent. */
  readonly unconstrainedUpside: number;
}

/**
 * Default model:
 *   coefficient = weight(criticality) × share
 *   share       = weight / Σ weights of all suppliers for that capability
 * so a critical sole source transmits 100%, and a shock to one of several
 * suppliers is partly absorbed by the others. Upside only flows fully when the
 * capability is currently capacity-constrained; otherwise the next bottleneck caps it.
 */
export class CriticalityWeightedPolicy implements TransmissionPolicy {
  static readonly DEFAULTS: CriticalityWeightedPolicyConfig = {
    weights: { critical: 1, high: 0.6, medium: 0.3, low: 0.1 },
    hopDamping: 0.75,
    unconstrainedUpside: 0.25,
  };

  constructor(private readonly config: CriticalityWeightedPolicyConfig = CriticalityWeightedPolicy.DEFAULTS) {
    const inRange = (value: number) => value >= 0 && value <= 1;
    for (const level of Criticality.all()) {
      invariant(inRange(config.weights[level.id] ?? -1), `Weight for criticality "${level.id}" must be within 0..1`);
    }
    invariant(inRange(config.hopDamping), "hopDamping must be within 0..1");
    invariant(inRange(config.unconstrainedUpside), "unconstrainedUpside must be within 0..1");
  }

  get hopDamping(): number {
    return this.config.hopDamping;
  }

  edgeCoefficient(edge: Dependency, siblings: readonly Dependency[], capability: Capability, direction: ImpactDirection): number {
    const weight = this.weightOf(edge.criticality);
    const total = siblings.reduce((sum, sibling) => sum + this.weightOf(sibling.criticality), 0);
    const share = total > 0 ? weight / total : 0;
    const upside = direction === "upside" && !capability.isConstrained ? this.config.unconstrainedUpside : 1;
    return weight * share * upside;
  }

  /** Parameters, for documentation and the Guide. */
  describe(): CriticalityWeightedPolicyConfig {
    return this.config;
  }

  private weightOf(criticality: Criticality): number {
    return this.config.weights[criticality.id];
  }
}
