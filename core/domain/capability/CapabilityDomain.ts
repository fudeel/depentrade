import { EnumRegistry } from "../shared/EnumRegistry";

/** Broad family of capabilities, used to group and order a dependency tree. */
export class CapabilityDomain {
  private static readonly registry = new EnumRegistry<CapabilityDomain>("capability domain");

  static readonly DESIGN = CapabilityDomain.define("design", "Design");
  static readonly FABRICATION = CapabilityDomain.define("fabrication", "Fabrication");
  static readonly MEMORY = CapabilityDomain.define("memory", "Memory");
  static readonly PACKAGING = CapabilityDomain.define("packaging", "Packaging");
  static readonly SYSTEMS = CapabilityDomain.define("systems", "Systems");
  static readonly NETWORKING = CapabilityDomain.define("networking", "Networking");
  static readonly EQUIPMENT = CapabilityDomain.define("equipment", "Equipment");
  static readonly MATERIALS = CapabilityDomain.define("materials", "Materials");
  static readonly LOGISTICS = CapabilityDomain.define("logistics", "Logistics");

  private constructor(
    readonly id: string,
    readonly label: string,
    /** Display order; follows declaration order. */
    readonly order: number,
  ) {}

  private static define(id: string, label: string): CapabilityDomain {
    return CapabilityDomain.registry.register(new CapabilityDomain(id, label, CapabilityDomain.registry.size));
  }

  static fromId(id: string): CapabilityDomain {
    return CapabilityDomain.registry.get(id);
  }

  static all(): readonly CapabilityDomain[] {
    return CapabilityDomain.registry.all();
  }
}
