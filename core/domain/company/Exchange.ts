import { EnumRegistry } from "../shared/EnumRegistry";
import { Country } from "./Country";

/** A stock exchange on which a company's securities trade. */
export class Exchange {
  private static readonly registry = new EnumRegistry<Exchange>("exchange");

  static readonly NASDAQ = Exchange.define("NASDAQ", "NASDAQ", "Nasdaq", "US");
  static readonly NYSE = Exchange.define("NYSE", "NYSE", "New York Stock Exchange", "US");
  static readonly TWSE = Exchange.define("TWSE", "TWSE", "Taiwan Stock Exchange", "TW");
  static readonly TPEX = Exchange.define("TPEX", "TPEx", "Taipei Exchange", "TW");
  static readonly KRX = Exchange.define("KRX", "KRX", "Korea Exchange", "KR");
  static readonly TSE = Exchange.define("TSE", "TSE", "Tokyo Stock Exchange", "JP");
  static readonly XETRA = Exchange.define("XETRA", "XETRA", "Deutsche Börse Xetra", "DE");
  static readonly EURONEXT_AMSTERDAM = Exchange.define("EURONEXT_AMSTERDAM", "AMS", "Euronext Amsterdam", "NL");
  static readonly EURONEXT_PARIS = Exchange.define("EURONEXT_PARIS", "PAR", "Euronext Paris", "FR");

  private constructor(
    readonly id: string,
    /** Short prefix used when displaying a symbol, e.g. "NASDAQ:NVDA". */
    readonly displayCode: string,
    readonly name: string,
    readonly country: Country,
  ) {}

  private static define(id: string, displayCode: string, name: string, countryCode: string): Exchange {
    return Exchange.registry.register(new Exchange(id, displayCode, name, Country.of(countryCode)));
  }

  static fromId(id: string): Exchange {
    return Exchange.registry.get(id);
  }

  static all(): readonly Exchange[] {
    return Exchange.registry.all();
  }

  get isUnitedStates(): boolean {
    return this.country.code === "US";
  }
}
