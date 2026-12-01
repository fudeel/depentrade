import { invariant } from "../shared/errors";
import { GicsClassification } from "./GicsClassification";
import type { IndustryClassification } from "./IndustryClassification";
import { SicClassification } from "./SicClassification";

export type ClassificationCreator = (code: string, label: string) => IndustryClassification;

/**
 * Creates classifications by scheme name. New schemes (NAICS, TSE 33-sector,
 * ...) are added by registering a creator — no existing code changes.
 */
export class IndustryClassificationFactory {
  private readonly creators = new Map<string, ClassificationCreator>();

  static withDefaultSchemes(): IndustryClassificationFactory {
    return new IndustryClassificationFactory()
      .register(GicsClassification.SCHEME, (code, label) => GicsClassification.create(code, label))
      .register(SicClassification.SCHEME, (code, label) => SicClassification.create(code, label));
  }

  register(scheme: string, creator: ClassificationCreator): this {
    invariant(!this.creators.has(scheme), `Classification scheme "${scheme}" is already registered`);
    this.creators.set(scheme, creator);
    return this;
  }

  supports(scheme: string): boolean {
    return this.creators.has(scheme);
  }

  create(scheme: string, code: string, label: string): IndustryClassification {
    const creator = this.creators.get(scheme);
    invariant(creator, `Unsupported classification scheme "${scheme}"`);
    return creator(code, label);
  }
}
