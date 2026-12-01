import { EnumRegistry } from "../shared/EnumRegistry";

/** How badly the dependent would be hurt if this supplier were disrupted. */
export class Criticality {
  private static readonly registry = new EnumRegistry<Criticality>("criticality");

  static readonly LOW = Criticality.define("low", "Low", 1, "Easily substituted; limited impact if disrupted.");
  static readonly MEDIUM = Criticality.define("medium", "Medium", 2, "Substitutable with moderate cost or delay.");
  static readonly HIGH = Criticality.define("high", "High", 3, "Hard to substitute; disruption would delay products.");
  static readonly CRITICAL = Criticality.define("critical", "Critical", 4, "No practical short-term substitute; disruption halts output.");

  private constructor(
    readonly id: string,
    readonly label: string,
    readonly rank: number,
    readonly description: string,
  ) {}

  private static define(id: string, label: string, rank: number, description: string): Criticality {
    return Criticality.registry.register(new Criticality(id, label, rank, description));
  }

  static fromId(id: string): Criticality {
    return Criticality.registry.get(id);
  }

  /** Ordered from most to least severe. */
  static all(): readonly Criticality[] {
    return [...Criticality.registry.all()].sort(Criticality.mostSevereFirst);
  }

  static mostSevereFirst(a: Criticality, b: Criticality): number {
    return b.rank - a.rank;
  }

  static max(a: Criticality, b: Criticality): Criticality {
    return a.rank >= b.rank ? a : b;
  }

  isAtLeast(other: Criticality): boolean {
    return this.rank >= other.rank;
  }
}
