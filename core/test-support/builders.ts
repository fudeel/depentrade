import { Capability } from "@/core/domain/capability/Capability";
import { CapabilityDomain } from "@/core/domain/capability/CapabilityDomain";
import { Company } from "@/core/domain/company/Company";
import { Country } from "@/core/domain/company/Country";
import { Exchange } from "@/core/domain/company/Exchange";
import { Listing } from "@/core/domain/company/Listing";
import type { IndustryClassification } from "@/core/domain/classification/IndustryClassification";
import { Criticality } from "@/core/domain/dependency/Criticality";
import { Dependency } from "@/core/domain/dependency/Dependency";
import { Evidence, EvidenceLevel } from "@/core/domain/dependency/Evidence";

/** Terse factories for unit tests. */

export function aCompany(
  id: string,
  overrides: { country?: string; listings?: Listing[]; classifications?: IndustryClassification[] } = {},
): Company {
  return Company.create({
    id,
    name: id.toUpperCase(),
    country: Country.of(overrides.country ?? "US"),
    listings: overrides.listings ?? [Listing.create(Exchange.NASDAQ, id.slice(0, 4))],
    classifications: overrides.classifications ?? [],
    summary: `${id} summary`,
  });
}

export function aCapability(id: string, domain: CapabilityDomain = CapabilityDomain.FABRICATION, constrained = false): Capability {
  return Capability.create({
    id,
    name: `Capability ${id}`,
    domain,
    description: `${id} description`,
    constrained,
    upside: `${id} up`,
    downside: `${id} down`,
  });
}

export function aDependency(
  dependentId: string,
  supplierId: string,
  capabilityId: string,
  criticality: Criticality = Criticality.HIGH,
  evidence: EvidenceLevel = EvidenceLevel.DISCLOSED,
): Dependency {
  return Dependency.create({
    dependentId,
    supplierId,
    capabilityId,
    criticality,
    evidence: Evidence.create(evidence, "test"),
    rationale: `${dependentId} needs ${supplierId}`,
  });
}
