import type { DependencyChainView } from "@/core/presentation/view-models";

/** Shock presets, in points of the supplier's capacity (−100 = full outage). */
export const SHOCK_PRESETS = [-100, -50, -20, 20, 50, 100] as const;

/**
 * Signed impact (−100..+100) on every company affected by a shock at `sourceId`.
 * Negative shocks use the downside profile, positive ones the upside profile.
 * The source itself carries the shock unchanged.
 */
export function impactsFor(view: DependencyChainView, sourceId: string, shock: number): ReadonlyMap<string, number> {
  const profile = view.impact[sourceId];
  if (!profile) return new Map();
  const sensitivities = shock < 0 ? profile.down : profile.up;
  const impacts = new Map<string, number>([[sourceId, shock]]);
  for (const [companyId, sensitivity] of Object.entries(sensitivities)) {
    impacts.set(companyId, shock * sensitivity);
  }
  return impacts;
}

/** Edges between the same two companies collapse into one visual link. */
export interface ChainLink {
  readonly key: string;
  readonly dependentId: string;
  readonly supplierId: string;
  readonly rank: number;
}

export function linksOf(view: DependencyChainView): readonly ChainLink[] {
  const links = new Map<string, ChainLink>();
  for (const edge of view.edges) {
    const key = `${edge.dependentId}>${edge.supplierId}`;
    const existing = links.get(key);
    if (!existing || existing.rank < edge.criticality.rank) {
      links.set(key, { key, dependentId: edge.dependentId, supplierId: edge.supplierId, rank: edge.criticality.rank });
    }
  }
  return [...links.values()];
}
