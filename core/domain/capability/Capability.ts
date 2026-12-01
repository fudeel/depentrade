import { invariant } from "../shared/errors";
import type { CapabilityDomain } from "./CapabilityDomain";

export interface CapabilityProps {
  readonly id: string;
  readonly name: string;
  readonly domain: CapabilityDomain;
  readonly description: string;
  /** Capacity is currently the binding limit, so improvements flow straight through. */
  readonly constrained: boolean;
  /** What a positive shock at a supplier of this capability looks like (short phrase). */
  readonly upside: string;
  /** What a negative shock looks like (short phrase). */
  readonly downside: string;
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * What a dependent company actually needs from a supplier ("Leading-edge
 * foundry", "HBM", "EUV lithography"). Functional, not an official industry code.
 */
export class Capability {
  private constructor(private readonly props: CapabilityProps) {}

  static create(props: CapabilityProps): Capability {
    invariant(SLUG_PATTERN.test(props.id), `Capability id "${props.id}" must be a lowercase slug`);
    invariant(props.name.trim().length > 0, `Capability "${props.id}" needs a name`);
    invariant(props.description.trim().length > 0, `Capability "${props.id}" needs a description`);
    invariant(props.upside.trim().length > 0 && props.downside.trim().length > 0, `Capability "${props.id}" needs upside and downside drivers`);
    return new Capability(props);
  }

  get id(): string {
    return this.props.id;
  }

  get name(): string {
    return this.props.name;
  }

  get domain(): CapabilityDomain {
    return this.props.domain;
  }

  get description(): string {
    return this.props.description;
  }

  get isConstrained(): boolean {
    return this.props.constrained;
  }

  get upside(): string {
    return this.props.upside;
  }

  get downside(): string {
    return this.props.downside;
  }
}
