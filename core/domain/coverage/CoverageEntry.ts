import { invariant } from "../shared/errors";

export type CoverageStatus = "researched" | "in-progress";

export interface CoverageEntryProps {
  readonly companyId: string;
  readonly status: CoverageStatus;
  /** ISO date (YYYY-MM-DD) of the last review of this company's chain. */
  readonly reviewedOn: string;
  /** What the research does and does not cover. */
  readonly scope: string;
}

/** Marks a company whose dependency chain has been researched as a root. */
export class CoverageEntry {
  private constructor(private readonly props: CoverageEntryProps) {}

  static create(props: CoverageEntryProps): CoverageEntry {
    invariant(/^\d{4}-\d{2}-\d{2}$/.test(props.reviewedOn), `Coverage for "${props.companyId}" needs an ISO review date`);
    invariant(props.scope.trim().length > 0, `Coverage for "${props.companyId}" needs a scope`);
    return new CoverageEntry(props);
  }

  get companyId(): string {
    return this.props.companyId;
  }

  get status(): CoverageStatus {
    return this.props.status;
  }

  get reviewedOn(): string {
    return this.props.reviewedOn;
  }

  get scope(): string {
    return this.props.scope;
  }
}
