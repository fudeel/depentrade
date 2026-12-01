import { invariant } from "../shared/errors";

const COUNTRY_NAMES: Readonly<Record<string, string>> = {
  CN: "China",
  DE: "Germany",
  FR: "France",
  GB: "United Kingdom",
  IE: "Ireland",
  JP: "Japan",
  KR: "South Korea",
  NL: "Netherlands",
  TH: "Thailand",
  TW: "Taiwan",
  US: "United States",
};

/** ISO 3166-1 alpha-2 country, used for headquarters and exchange locations. */
export class Country {
  private constructor(
    readonly code: string,
    readonly name: string,
  ) {}

  static of(code: string): Country {
    const normalized = code.trim().toUpperCase();
    invariant(/^[A-Z]{2}$/.test(normalized), `Invalid ISO 3166-1 alpha-2 country code "${code}"`);
    return new Country(normalized, COUNTRY_NAMES[normalized] ?? normalized);
  }

  equals(other: Country): boolean {
    return this.code === other.code;
  }
}
