import type { Capability } from "@/core/domain/capability/Capability";

export interface CapabilityRepository {
  findAll(): Promise<readonly Capability[]>;
}
