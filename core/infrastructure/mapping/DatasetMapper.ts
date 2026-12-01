import { Capability } from "@/core/domain/capability/Capability";
import { CapabilityDomain } from "@/core/domain/capability/CapabilityDomain";
import type { IndustryClassificationFactory } from "@/core/domain/classification/IndustryClassificationFactory";
import { Company } from "@/core/domain/company/Company";
import { Country } from "@/core/domain/company/Country";
import { Exchange } from "@/core/domain/company/Exchange";
import { Listing } from "@/core/domain/company/Listing";
import { CoverageEntry } from "@/core/domain/coverage/CoverageEntry";
import { Criticality } from "@/core/domain/dependency/Criticality";
import { Dependency } from "@/core/domain/dependency/Dependency";
import { Evidence, EvidenceLevel } from "@/core/domain/dependency/Evidence";
import type { CapabilityRecord, CompanyRecord, CoverageRecord, DependencyRecord } from "../seed/records";

/** Translates authored records into validated domain entities. */
export class DatasetMapper {
  constructor(private readonly classifications: IndustryClassificationFactory) {}

  toCompany(record: CompanyRecord): Company {
    return Company.create({
      id: record.id,
      name: record.name,
      country: Country.of(record.country),
      listings: record.listings.map((l) => Listing.create(Exchange.fromId(l.exchange), l.symbol, l.kind)),
      classifications: record.classifications.map((c) => this.classifications.create(c.scheme, c.code, c.label)),
      summary: record.summary,
      ownership: record.ownership,
    });
  }

  toCapability(record: CapabilityRecord): Capability {
    return Capability.create({
      id: record.id,
      name: record.name,
      domain: CapabilityDomain.fromId(record.domain),
      description: record.description,
      constrained: record.constrained ?? false,
      upside: record.upside,
      downside: record.downside,
    });
  }

  toDependency(record: DependencyRecord): Dependency {
    return Dependency.create({
      dependentId: record.dependent,
      supplierId: record.supplier,
      capabilityId: record.capability,
      criticality: Criticality.fromId(record.criticality),
      evidence: Evidence.create(EvidenceLevel.fromId(record.evidence), record.source),
      rationale: record.rationale,
    });
  }

  toCoverage(record: CoverageRecord): CoverageEntry {
    return CoverageEntry.create(record);
  }
}
