import type { IndustryClassification } from "../classification/IndustryClassification";
import { invariant } from "../shared/errors";
import type { Country } from "./Country";
import type { Listing } from "./Listing";

export interface CompanyProps {
  /** Stable slug, independent of tickers (which change with listings). */
  readonly id: string;
  readonly name: string;
  /** Country of headquarters / main operations. */
  readonly country: Country;
  /** Ordered by priority; the first entry is the primary listing. Empty when not publicly traded. */
  readonly listings: readonly Listing[];
  /** At most one classification per scheme. */
  readonly classifications: readonly IndustryClassification[];
  readonly summary: string;
  /** Ownership context that matters for investability (parent, controlling holder, ...). */
  readonly ownership?: string;
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class Company {
  private constructor(private readonly props: CompanyProps) {}

  static create(props: CompanyProps): Company {
    invariant(SLUG_PATTERN.test(props.id), `Company id "${props.id}" must be a lowercase slug`);
    invariant(props.name.trim().length > 0, `Company "${props.id}" needs a name`);
    invariant(props.summary.trim().length > 0, `Company "${props.id}" needs a summary`);

    const schemes = props.classifications.map((c) => c.scheme);
    invariant(new Set(schemes).size === schemes.length, `Company "${props.id}" has more than one classification per scheme`);

    const symbols = props.listings.map((l) => l.displaySymbol);
    invariant(new Set(symbols).size === symbols.length, `Company "${props.id}" has duplicate listings`);

    return new Company({
      ...props,
      listings: Object.freeze([...props.listings]),
      classifications: Object.freeze([...props.classifications]),
    });
  }

  get id(): string {
    return this.props.id;
  }

  get name(): string {
    return this.props.name;
  }

  get country(): Country {
    return this.props.country;
  }

  get listings(): readonly Listing[] {
    return this.props.listings;
  }

  get classifications(): readonly IndustryClassification[] {
    return this.props.classifications;
  }

  get summary(): string {
    return this.props.summary;
  }

  get ownership(): string | undefined {
    return this.props.ownership;
  }

  get isListed(): boolean {
    return this.props.listings.length > 0;
  }

  get primaryListing(): Listing | undefined {
    return this.props.listings[0];
  }

  /** First listing on a US exchange (ordinary shares or depositary receipts). */
  get usListing(): Listing | undefined {
    return this.props.listings.find((listing) => listing.isUnitedStates);
  }

  classification(scheme: string): IndustryClassification | undefined {
    return this.props.classifications.find((c) => c.scheme === scheme);
  }

  equals(other: Company): boolean {
    return this.id === other.id;
  }
}
