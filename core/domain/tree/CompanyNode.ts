import type { Capability } from "../capability/Capability";
import type { Company } from "../company/Company";
import { Criticality } from "../dependency/Criticality";
import type { Dependency } from "../dependency/Dependency";
import { invariant } from "../shared/errors";

/**
 * Why a node has (or has not) children:
 * - expanded:  its suppliers are listed below it.
 * - leaf:      no suppliers are recorded for it.
 * - reference: it is expanded elsewhere in the tree (shallowest occurrence wins).
 * - cycle:     it already appears among its own ancestors.
 * - truncated: it has suppliers, but the maximum depth was reached.
 */
export type NodeExpansion = "expanded" | "leaf" | "reference" | "cycle" | "truncated";

/** One occurrence of a company in a dependency tree. */
export class CompanyNode {
  constructor(
    readonly company: Company,
    readonly depth: number,
    readonly expansion: NodeExpansion,
    /** The edge from the parent; undefined only for the root. */
    readonly incoming: Dependency | undefined,
    readonly branches: readonly CapabilityBranch[] = [],
  ) {
    invariant(expansion === "expanded" || branches.length === 0, `Only expanded nodes can have suppliers (${company.id})`);
    invariant((depth === 0) === (incoming === undefined), `Only the root node may lack an incoming dependency (${company.id})`);
  }

  get isRoot(): boolean {
    return this.depth === 0;
  }

  children(): readonly CompanyNode[] {
    return this.branches.flatMap((branch) => branch.nodes);
  }
}

/** The suppliers of one company for one capability. */
export class CapabilityBranch {
  constructor(
    readonly capability: Capability,
    readonly nodes: readonly CompanyNode[],
  ) {
    invariant(nodes.length > 0, `Capability branch "${capability.id}" needs at least one supplier`);
    invariant(
      nodes.every((node) => node.incoming?.capabilityId === capability.id),
      `Every supplier in branch "${capability.id}" must be linked through that capability`,
    );
  }

  /** Only one supplier is known for this capability. */
  get isSingleSourced(): boolean {
    return this.nodes.length === 1;
  }

  get highestCriticality(): Criticality {
    return this.nodes.reduce((max, node) => Criticality.max(max, node.incoming!.criticality), Criticality.LOW);
  }
}
