import { invariant } from "../shared/errors";
import type { Criticality } from "./Criticality";
import type { Evidence } from "./Evidence";

export interface DependencyProps {
  /** The company that needs the capability. */
  readonly dependentId: string;
  /** The company that provides it. */
  readonly supplierId: string;
  readonly capabilityId: string;
  readonly criticality: Criticality;
  readonly evidence: Evidence;
  /** What exactly is supplied and why it matters. */
  readonly rationale: string;
}

/** A directed edge: `dependent` relies on `supplier` for one capability. */
export class Dependency {
  private constructor(
    readonly id: string,
    private readonly props: DependencyProps,
  ) {}

  static create(props: DependencyProps): Dependency {
    invariant(props.dependentId !== props.supplierId, `A company cannot depend on itself ("${props.dependentId}")`);
    invariant(props.rationale.trim().length > 0, `Dependency ${props.dependentId} → ${props.supplierId} needs a rationale`);
    return new Dependency(Dependency.composeId(props.dependentId, props.supplierId, props.capabilityId), props);
  }

  /** One company can supply another with several capabilities, so the capability is part of the identity. */
  static composeId(dependentId: string, supplierId: string, capabilityId: string): string {
    return `${dependentId}>${supplierId}#${capabilityId}`;
  }

  get dependentId(): string {
    return this.props.dependentId;
  }

  get supplierId(): string {
    return this.props.supplierId;
  }

  get capabilityId(): string {
    return this.props.capabilityId;
  }

  get criticality(): Criticality {
    return this.props.criticality;
  }

  get evidence(): Evidence {
    return this.props.evidence;
  }

  get rationale(): string {
    return this.props.rationale;
  }
}
