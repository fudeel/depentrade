import type { Capability } from "@/core/domain/capability/Capability";
import type { Company } from "@/core/domain/company/Company";
import type { CapabilityView, CompanyView, LevelView } from "./view-models";

/** Small, shared domain → view mappings. */

export function toLevelView(level: { id: string; label: string; rank: number; description: string }): LevelView {
  return { id: level.id, label: level.label, rank: level.rank, description: level.description };
}

export function toCapabilityView(capability: Capability): CapabilityView {
  return {
    id: capability.id,
    name: capability.name,
    description: capability.description,
    domainId: capability.domain.id,
    constrained: capability.isConstrained,
    upside: capability.upside,
    downside: capability.downside,
  };
}

export function toCompanyView(company: Company): CompanyView {
  return {
    id: company.id,
    name: company.name,
    country: { code: company.country.code, name: company.country.name },
    listings: company.listings.map((listing) => ({
      display: listing.displaySymbol,
      exchangeName: listing.exchange.name,
      isUnitedStates: listing.isUnitedStates,
      isDepositaryReceipt: listing.isDepositaryReceipt,
    })),
    classifications: company.classifications.map((c) => ({
      scheme: c.scheme,
      schemeName: c.schemeName,
      code: c.code,
      label: c.label,
      sector: c.sector,
    })),
    summary: company.summary,
    ownership: company.ownership ?? null,
  };
}

/** Rounds a 0..1 sensitivity to keep payloads small. */
export function roundSensitivity(value: number): number {
  return Math.round(value * 1000) / 1000;
}
