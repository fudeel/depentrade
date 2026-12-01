import type { AnalysisReport, AnalyzerDescription } from "@/core/application/analysis/AnalysisReport";

/*
 * Plain, JSON-serializable shapes handed to React components (including
 * Client Components). Domain classes never cross the server/client boundary.
 */

export interface ListingView {
  readonly display: string;
  readonly exchangeName: string;
  readonly isUnitedStates: boolean;
  readonly isDepositaryReceipt: boolean;
}

export interface ClassificationView {
  readonly scheme: string;
  readonly schemeName: string;
  readonly code: string;
  readonly label: string;
  readonly sector: string;
}

export interface CompanyView {
  readonly id: string;
  readonly name: string;
  readonly country: { readonly code: string; readonly name: string };
  readonly listings: readonly ListingView[];
  readonly classifications: readonly ClassificationView[];
  readonly summary: string;
  readonly ownership: string | null;
}

export interface LevelView {
  readonly id: string;
  readonly label: string;
  readonly rank: number;
  readonly description: string;
}

export interface DomainView {
  readonly id: string;
  readonly label: string;
}

export interface CapabilityView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly domainId: string;
  readonly constrained: boolean;
  readonly upside: string;
  readonly downside: string;
}

/** A company placed on the chain map. */
export interface MapNodeView {
  readonly companyId: string;
  /** Shallowest number of hops from the root (0 = root). */
  readonly tier: number;
  /** Domain of its most important role; null for the root. */
  readonly domainId: string | null;
}

/** A dependency edge: `dependentId` relies on `supplierId` for one capability. */
export interface MapEdgeView {
  readonly id: string;
  readonly dependentId: string;
  readonly supplierId: string;
  readonly capabilityId: string;
  readonly criticality: LevelView;
  readonly evidence: LevelView & { readonly source: string };
  readonly rationale: string;
}

/** Sensitivity (0..1) of each affected company to a unit shock at one supplier. */
export interface ImpactProfileView {
  readonly down: Readonly<Record<string, number>>;
  readonly up: Readonly<Record<string, number>>;
}

/** How strongly the root reacts to a full shock at a supplier. */
export interface MoverView {
  readonly companyId: string;
  readonly down: number;
  readonly up: number;
}

export interface ChainStatsView {
  readonly suppliers: number;
  readonly dependencies: number;
  readonly capabilities: number;
  readonly countries: number;
  readonly depth: number;
  readonly disclosedDependencies: number;
}

export interface CoverageView {
  readonly status: string;
  readonly reviewedOn: string;
  readonly scope: string;
}

export interface DependencyChainView {
  readonly rootId: string;
  readonly companies: Readonly<Record<string, CompanyView>>;
  readonly capabilities: Readonly<Record<string, CapabilityView>>;
  readonly domains: readonly DomainView[];
  readonly nodes: readonly MapNodeView[];
  readonly edges: readonly MapEdgeView[];
  /** Keyed by the shocked supplier's id. */
  readonly impact: Readonly<Record<string, ImpactProfileView>>;
  /** Suppliers ranked by downside impact on the root. */
  readonly movers: readonly MoverView[];
  readonly stats: ChainStatsView;
  readonly reports: readonly AnalysisReport[];
  readonly coverage: CoverageView | null;
}

export interface MethodologyView {
  readonly domains: readonly DomainView[];
  readonly capabilities: readonly CapabilityView[];
  readonly criticality: readonly (LevelView & { readonly weight: number })[];
  readonly evidence: readonly LevelView[];
  readonly analyzers: readonly AnalyzerDescription[];
  readonly impactModel: { readonly hopDamping: number; readonly unconstrainedUpside: number };
}

/** One hop of a supplier's path to the forecast company: "<capability> → <dependent>". */
export interface ForecastRouteStepView {
  readonly capability: string;
  readonly dependent: string;
}

export interface SupplierEffectView {
  readonly companyId: string;
  readonly name: string;
  readonly domainId: string | null;
  /** Dollar change in the estimate from this supplier's current inputs vs. its training average. */
  readonly priceEffectUsd: number;
  /** Ordered supplier → forecast company; empty when the service sent no path. */
  readonly route: readonly ForecastRouteStepView[];
}

interface ForecastPanelBase {
  readonly companyName: string;
  /** ISO date of the requested Nasdaq session. */
  readonly session: string;
}

export type PriceForecastView =
  | (ForecastPanelBase & {
      readonly status: "issued";
      readonly expectedCloseUsd: number;
      readonly interval80Usd: readonly [number, number];
      readonly previousSession: string;
      readonly previousCloseUsd: number;
      /** Expected close vs. previous close, in percent. */
      readonly changePercent: number;
      /** ISO date-times (UTC). */
      readonly cutoffUtc: string;
      readonly issuedAt: string;
      readonly issuedDuringSession: boolean;
      readonly supplierEffects: readonly SupplierEffectView[];
      readonly suppliersAvailable: number;
      readonly model: {
        readonly label: string;
        /** Short, human-comparable prefix of the immutable model hash. */
        readonly version: string;
        readonly trainedThrough: string;
      };
      readonly holdout: {
        readonly sessions: number;
        readonly modelMaeUsd: number;
        readonly previousCloseMaeUsd: number;
        /** 0..1 share of holdout closes inside the 80% interval. */
        readonly intervalCoverage: number;
      };
    })
  | (ForecastPanelBase & { readonly status: "withheld"; readonly message: string })
  | (ForecastPanelBase & { readonly status: "failed"; readonly message: string; readonly retryable: boolean });
