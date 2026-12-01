import { EnumRegistry } from "../shared/EnumRegistry";
import { invariant } from "../shared/errors";

/** How strongly a dependency is backed by public information. */
export class EvidenceLevel {
  private static readonly registry = new EnumRegistry<EvidenceLevel>("evidence level");

  static readonly DISCLOSED = EvidenceLevel.define(
    "disclosed",
    "Disclosed",
    3,
    "Named in an official filing or announcement by one of the two companies.",
  );
  static readonly REPORTED = EvidenceLevel.define(
    "reported",
    "Reported",
    2,
    "Widely reported by the industry, press or analysts, but not confirmed in an official filing.",
  );
  static readonly INFERRED = EvidenceLevel.define(
    "inferred",
    "Inferred",
    1,
    "Inferred from industry structure. Treat as a placeholder until evidence is found.",
  );

  private constructor(
    readonly id: string,
    readonly label: string,
    readonly rank: number,
    readonly description: string,
  ) {}

  private static define(id: string, label: string, rank: number, description: string): EvidenceLevel {
    return EvidenceLevel.registry.register(new EvidenceLevel(id, label, rank, description));
  }

  static fromId(id: string): EvidenceLevel {
    return EvidenceLevel.registry.get(id);
  }

  /** Ordered from strongest to weakest. */
  static all(): readonly EvidenceLevel[] {
    return [...EvidenceLevel.registry.all()].sort((a, b) => b.rank - a.rank);
  }
}

/** The evidence level plus a human-readable pointer to where it comes from. */
export class Evidence {
  private constructor(
    readonly level: EvidenceLevel,
    readonly source: string,
  ) {}

  static create(level: EvidenceLevel, source: string): Evidence {
    invariant(source.trim().length > 0, "Evidence needs a source description");
    return new Evidence(level, source.trim());
  }
}
