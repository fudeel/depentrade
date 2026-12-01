import type { Company } from "@/core/domain/company/Company";

export interface CompanyRepository {
  findById(id: string): Promise<Company | undefined>;
  /** Returns the companies that exist; unknown ids are skipped. */
  findManyByIds(ids: readonly string[]): Promise<readonly Company[]>;
}
