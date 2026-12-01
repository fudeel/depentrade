import type { Dataset } from "./records";

export class DatasetIntegrityError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`Dataset has ${issues.length} integrity issue(s):\n- ${issues.join("\n- ")}`);
    this.name = "DatasetIntegrityError";
  }
}

/**
 * Cross-record checks that single entities cannot enforce on their own:
 * unique ids, resolvable references, no duplicate edges.
 * Per-entity rules (slug format, valid codes, ...) live in the domain factories.
 */
export class DatasetValidator {
  validate(dataset: Dataset): readonly string[] {
    const issues: string[] = [];
    const companyIds = this.collectIds(dataset.companies.map((c) => c.id), "company", issues);
    const capabilityIds = this.collectIds(dataset.capabilities.map((c) => c.id), "capability", issues);

    const edges = new Set<string>();
    for (const d of dataset.dependencies) {
      const label = `${d.dependent} → ${d.supplier} (${d.capability})`;
      if (!companyIds.has(d.dependent)) issues.push(`${label}: unknown dependent "${d.dependent}"`);
      if (!companyIds.has(d.supplier)) issues.push(`${label}: unknown supplier "${d.supplier}"`);
      if (!capabilityIds.has(d.capability)) issues.push(`${label}: unknown capability "${d.capability}"`);
      const key = `${d.dependent}|${d.supplier}|${d.capability}`;
      if (edges.has(key)) issues.push(`${label}: duplicate dependency`);
      edges.add(key);
    }

    const covered = new Set<string>();
    for (const entry of dataset.coverage) {
      if (!companyIds.has(entry.companyId)) issues.push(`Coverage: unknown company "${entry.companyId}"`);
      if (covered.has(entry.companyId)) issues.push(`Coverage: duplicate entry for "${entry.companyId}"`);
      covered.add(entry.companyId);
    }

    const referenced = new Set(dataset.dependencies.flatMap((d) => [d.dependent, d.supplier]));
    for (const id of companyIds) {
      if (!referenced.has(id) && !covered.has(id)) issues.push(`Company "${id}" is not connected to any dependency`);
    }

    return issues;
  }

  assertValid(dataset: Dataset): void {
    const issues = this.validate(dataset);
    if (issues.length > 0) {
      throw new DatasetIntegrityError(issues);
    }
  }

  private collectIds(ids: readonly string[], kind: string, issues: string[]): Set<string> {
    const unique = new Set<string>();
    for (const id of ids) {
      if (unique.has(id)) issues.push(`Duplicate ${kind} id "${id}"`);
      unique.add(id);
    }
    return unique;
  }
}
