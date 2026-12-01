import { invariant } from "../shared/errors";
import { IndustryClassification } from "./IndustryClassification";

interface SicDivision {
  readonly from: number;
  readonly to: number;
  readonly name: string;
}

const SIC_DIVISIONS: readonly SicDivision[] = [
  { from: 100, to: 999, name: "Agriculture, Forestry & Fishing" },
  { from: 1000, to: 1499, name: "Mining" },
  { from: 1500, to: 1799, name: "Construction" },
  { from: 2000, to: 3999, name: "Manufacturing" },
  { from: 4000, to: 4999, name: "Transportation, Communications & Utilities" },
  { from: 5000, to: 5199, name: "Wholesale Trade" },
  { from: 5200, to: 5999, name: "Retail Trade" },
  { from: 6000, to: 6799, name: "Finance, Insurance & Real Estate" },
  { from: 7000, to: 8999, name: "Services" },
  { from: 9100, to: 9729, name: "Public Administration" },
  { from: 9900, to: 9999, name: "Nonclassifiable" },
];

/**
 * Standard Industrial Classification code, as assigned by the SEC to every
 * EDGAR registrant. Only companies that file with the SEC carry one.
 */
export class SicClassification extends IndustryClassification {
  static readonly SCHEME = "SIC";

  private constructor(
    code: string,
    label: string,
    private readonly division: SicDivision,
  ) {
    super(code, label);
  }

  static create(code: string, label: string): SicClassification {
    invariant(/^\d{4}$/.test(code), `SIC code "${code}" must have 4 digits`);
    const numeric = Number(code);
    const division = SIC_DIVISIONS.find((d) => numeric >= d.from && numeric <= d.to);
    invariant(division, `SIC code "${code}" is outside every SIC division`);
    return new SicClassification(code, label, division);
  }

  get scheme(): string {
    return SicClassification.SCHEME;
  }

  get schemeName(): string {
    return "Standard Industrial Classification (SEC EDGAR)";
  }

  get sector(): string {
    return this.division.name;
  }
}
