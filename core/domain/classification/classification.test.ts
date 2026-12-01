import { describe, expect, it } from "vitest";
import { InvariantViolationError } from "../shared/errors";
import { GicsClassification } from "./GicsClassification";
import { IndustryClassificationFactory } from "./IndustryClassificationFactory";
import { SicClassification } from "./SicClassification";

describe("GicsClassification", () => {
  it("derives the sector and level from the code", () => {
    const foods = GicsClassification.create("30202030", "Packaged Foods & Meats");
    expect(foods.sector).toBe("Consumer Staples");
    expect(foods.level).toBe("sub-industry");

    const chemicals = GicsClassification.create("151010", "Chemicals");
    expect(chemicals.sector).toBe("Materials");
    expect(chemicals.level).toBe("industry");
  });

  it("rejects malformed codes and unknown sectors", () => {
    expect(() => GicsClassification.create("453", "Odd length")).toThrow(InvariantViolationError);
    expect(() => GicsClassification.create("99000000", "Unknown sector")).toThrow(InvariantViolationError);
  });
});

describe("SicClassification", () => {
  it("maps a code to its SIC division", () => {
    expect(SicClassification.create("3674", "Semiconductors & Related Devices").sector).toBe("Manufacturing");
    expect(SicClassification.create("7372", "Services-Prepackaged Software").sector).toBe("Services");
    expect(SicClassification.create("4513", "Air Courier Services").sector).toBe("Transportation, Communications & Utilities");
  });

  it("rejects codes that are not four digits", () => {
    expect(() => SicClassification.create("367", "Too short")).toThrow(InvariantViolationError);
  });
});

describe("IndustryClassificationFactory", () => {
  it("creates classifications for registered schemes", () => {
    const factory = IndustryClassificationFactory.withDefaultSchemes();
    expect(factory.create("SIC", "3674", "Semiconductors").scheme).toBe("SIC");
    expect(factory.create("GICS", "45301020", "Semiconductors").sector).toBe("Information Technology");
  });

  it("is open for new schemes without modification", () => {
    const factory = IndustryClassificationFactory.withDefaultSchemes().register("NAICS", (code, label) =>
      SicClassification.create(code.slice(0, 4), label),
    );
    expect(factory.supports("NAICS")).toBe(true);
    expect(() => IndustryClassificationFactory.withDefaultSchemes().create("NAICS", "334413", "x")).toThrow(
      InvariantViolationError,
    );
  });
});
