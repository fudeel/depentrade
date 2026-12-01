import { invariant } from "../shared/errors";
import { IndustryClassification } from "./IndustryClassification";

const GICS_SECTORS: Readonly<Record<string, string>> = {
  "10": "Energy",
  "15": "Materials",
  "20": "Industrials",
  "25": "Consumer Discretionary",
  "30": "Consumer Staples",
  "35": "Health Care",
  "40": "Financials",
  "45": "Information Technology",
  "50": "Communication Services",
  "55": "Utilities",
  "60": "Real Estate",
};

export type GicsLevel = "sector" | "industry-group" | "industry" | "sub-industry";

const LEVEL_BY_LENGTH: Readonly<Record<number, GicsLevel>> = {
  2: "sector",
  4: "industry-group",
  6: "industry",
  8: "sub-industry",
};

/**
 * Global Industry Classification Standard (MSCI / S&P).
 * Codes may be recorded at any level (2, 4, 6 or 8 digits) so the dataset can
 * stay precise about what is actually known for a company.
 */
export class GicsClassification extends IndustryClassification {
  static readonly SCHEME = "GICS";

  private constructor(code: string, label: string) {
    super(code, label);
  }

  static create(code: string, label: string): GicsClassification {
    invariant(/^\d+$/.test(code) && code.length in LEVEL_BY_LENGTH, `GICS code "${code}" must have 2, 4, 6 or 8 digits`);
    invariant(code.slice(0, 2) in GICS_SECTORS, `Unknown GICS sector "${code.slice(0, 2)}"`);
    return new GicsClassification(code, label);
  }

  get scheme(): string {
    return GicsClassification.SCHEME;
  }

  get schemeName(): string {
    return "Global Industry Classification Standard";
  }

  get level(): GicsLevel {
    return LEVEL_BY_LENGTH[this.code.length];
  }

  get sectorCode(): string {
    return this.code.slice(0, 2);
  }

  get sector(): string {
    return GICS_SECTORS[this.sectorCode];
  }
}
