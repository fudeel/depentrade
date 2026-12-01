/**
 * Plain, serializable records the dataset is authored in. They are mapped to
 * domain entities (and validated) when the catalog is loaded, so the same
 * shapes can later come from JSON files, a database or an API.
 */

export interface ListingRecord {
  /** Exchange id, see `Exchange` (e.g. "NASDAQ", "TWSE"). */
  readonly exchange: string;
  readonly symbol: string;
  readonly kind?: "ordinary" | "depositary-receipt";
}

export interface ClassificationRecord {
  /** Scheme id, e.g. "GICS" or "SIC". */
  readonly scheme: string;
  readonly code: string;
  readonly label: string;
}

export interface CompanyRecord {
  readonly id: string;
  readonly name: string;
  /** ISO 3166-1 alpha-2 headquarters country. */
  readonly country: string;
  readonly listings: readonly ListingRecord[];
  readonly classifications: readonly ClassificationRecord[];
  readonly summary: string;
  readonly ownership?: string;
}

export interface CapabilityRecord {
  readonly id: string;
  readonly name: string;
  /** CapabilityDomain id. */
  readonly domain: string;
  readonly description: string;
  /** Capacity is currently the binding limit (analyst judgment as of the review date). */
  readonly constrained?: boolean;
  /** Short phrase: what a positive shock looks like. */
  readonly upside: string;
  /** Short phrase: what a negative shock looks like. */
  readonly downside: string;
}

export interface DependencyRecord {
  readonly dependent: string;
  readonly supplier: string;
  readonly capability: string;
  readonly criticality: "low" | "medium" | "high" | "critical";
  readonly evidence: "disclosed" | "reported" | "inferred";
  readonly source: string;
  readonly rationale: string;
}

export interface CoverageRecord {
  readonly companyId: string;
  readonly status: "researched" | "in-progress";
  readonly reviewedOn: string;
  readonly scope: string;
}

export interface Dataset {
  readonly companies: readonly CompanyRecord[];
  readonly capabilities: readonly CapabilityRecord[];
  readonly dependencies: readonly DependencyRecord[];
  readonly coverage: readonly CoverageRecord[];
}
