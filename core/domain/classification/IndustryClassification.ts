import { invariant } from "../shared/errors";

/**
 * An official industry code a company is registered under (GICS, SIC, ...).
 *
 * This is deliberately separate from the *capability* a company supplies in a
 * dependency chain: TSMC is registered as "Semiconductors", not "Foundry", and
 * Ajinomoto — the near-sole maker of ABF substrate film — is registered as a
 * food company. Keeping both lets the analysis surface those gaps.
 */
export abstract class IndustryClassification {
  protected constructor(
    readonly code: string,
    readonly label: string,
  ) {
    invariant(code.trim().length > 0, "Industry classification needs a code");
    invariant(label.trim().length > 0, `Industry classification ${code} needs a label`);
  }

  /** Short scheme identifier, e.g. "GICS" or "SIC". */
  abstract get scheme(): string;

  /** Full scheme name for display. */
  abstract get schemeName(): string;

  /** Top-level grouping within the scheme (GICS sector, SIC division). */
  abstract get sector(): string;

  get displayCode(): string {
    return `${this.scheme} ${this.code}`;
  }

  equals(other: IndustryClassification): boolean {
    return this.scheme === other.scheme && this.code === other.code;
  }
}
