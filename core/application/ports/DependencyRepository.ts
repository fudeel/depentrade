import type { Dependency } from "@/core/domain/dependency/Dependency";

export interface DependencyRepository {
  /** Direct suppliers of a company (one entry per supplier and capability). */
  findSuppliersOf(companyId: string): Promise<readonly Dependency[]>;
}
