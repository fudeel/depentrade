import type { CoverageEntry } from "@/core/domain/coverage/CoverageEntry";

export interface CoverageRepository {
  findAll(): Promise<readonly CoverageEntry[]>;
  findByCompanyId(companyId: string): Promise<CoverageEntry | undefined>;
}
