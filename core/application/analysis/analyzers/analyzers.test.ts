import { describe, expect, it } from "vitest";
import { GicsClassification } from "@/core/domain/classification/GicsClassification";
import { Exchange } from "@/core/domain/company/Exchange";
import { Listing } from "@/core/domain/company/Listing";
import { Criticality } from "@/core/domain/dependency/Criticality";
import { SupplyGraph } from "@/core/domain/graph/SupplyGraph";
import { DependencyTreeBuilder } from "@/core/domain/tree/DependencyTreeBuilder";
import { aCapability, aCompany, aDependency } from "@/core/test-support/builders";
import { CountryExposureAnalyzer } from "./CountryExposureAnalyzer";
import { InvestabilityAnalyzer } from "./InvestabilityAnalyzer";
import { OfficialSectorFootprintAnalyzer } from "./OfficialSectorFootprintAnalyzer";
import { SingleSourceChokepointAnalyzer } from "./SingleSourceChokepointAnalyzer";

const semis = GicsClassification.create("45301020", "Semiconductors");
const foods = GicsClassification.create("30202030", "Packaged Foods & Meats");

/**
 * root ── foundry ──▶ fab (TW) ── litho ──▶ scanner (NL)
 *      ── memory  ──▶ mem (KR)  ── litho ──▶ scanner
 *      ── film    ──▶ film-maker (JP, food company)
 *      ── optics  ──▶ private-optics (DE, unlisted)
 *      ── tools   ──▶ tool-a, tool-b (US)
 */
function buildTree() {
  const companies = [
    aCompany("root", { classifications: [semis] }),
    aCompany("fab", { country: "TW", listings: [Listing.create(Exchange.TWSE, "2330"), Listing.create(Exchange.NYSE, "TSM", "depositary-receipt")], classifications: [semis] }),
    aCompany("mem", { country: "KR", listings: [Listing.create(Exchange.KRX, "000660")], classifications: [semis] }),
    aCompany("scanner", { country: "NL", classifications: [semis] }),
    aCompany("film-maker", { country: "JP", listings: [Listing.create(Exchange.TSE, "2802")], classifications: [foods] }),
    aCompany("private-optics", { country: "DE", listings: [] }),
    aCompany("tool-a"),
    aCompany("tool-b"),
  ];
  const capabilities = ["foundry", "memory", "litho", "film", "optics", "tools"].map((id) => aCapability(id));
  const graph = new SupplyGraph(companies, capabilities, [
    aDependency("root", "fab", "foundry", Criticality.CRITICAL),
    aDependency("root", "mem", "memory", Criticality.HIGH),
    aDependency("root", "film-maker", "film", Criticality.CRITICAL),
    aDependency("root", "private-optics", "optics", Criticality.CRITICAL),
    aDependency("root", "tool-a", "tools", Criticality.MEDIUM),
    aDependency("root", "tool-b", "tools", Criticality.MEDIUM),
    aDependency("fab", "scanner", "litho", Criticality.CRITICAL),
    aDependency("mem", "scanner", "litho", Criticality.HIGH),
  ]);
  return new DependencyTreeBuilder().build(graph, "root", { maxDepth: 4 });
}

describe("SingleSourceChokepointAnalyzer", () => {
  it("groups one sole supplier across every dependent and ignores multi-sourced capabilities", () => {
    const report = new SingleSourceChokepointAnalyzer().analyze(buildTree());
    const scanner = report.findings.find((f) => f.key === "litho:scanner");

    expect(scanner?.severity).toBe("risk");
    expect(scanner?.subject?.id).toBe("scanner");
    expect(scanner?.companies.map((c) => c.id)).toEqual(["fab", "mem"]);
    expect(report.findings.some((f) => f.key.startsWith("tools:"))).toBe(false);
  });

  it("respects the minimum criticality", () => {
    const report = new SingleSourceChokepointAnalyzer(Criticality.CRITICAL).analyze(buildTree());
    expect(report.findings.some((f) => f.key === "memory:mem")).toBe(false);
    expect(report.findings.every((f) => f.severity === "risk")).toBe(true);
  });
});

describe("CountryExposureAnalyzer", () => {
  it("counts unique suppliers by headquarters country", () => {
    const report = new CountryExposureAnalyzer().analyze(buildTree());
    const us = report.findings.find((f) => f.key === "US");

    expect(report.findings[0].key).toBe("US");
    expect(us?.metric).toEqual({ value: 2, total: 7 });
    expect(report.findings.find((f) => f.key === "NL")?.metric).toEqual({ value: 1, total: 7 });
  });
});

describe("OfficialSectorFootprintAnalyzer", () => {
  it("flags suppliers registered outside the root company's sector", () => {
    const report = new OfficialSectorFootprintAnalyzer().analyze(buildTree());
    const staples = report.findings.find((f) => f.key === "Consumer Staples");

    expect(staples?.severity).toBe("watch");
    expect(staples?.companies.map((c) => c.id)).toEqual(["film-maker"]);
    expect(report.findings.find((f) => f.key === "Information Technology")?.severity).toBe("info");
    expect(report.findings.at(-1)?.key).toBe("Not classified");
  });
});

describe("InvestabilityAnalyzer", () => {
  it("separates US-listed, foreign-only and unlisted suppliers", () => {
    const report = new InvestabilityAnalyzer().analyze(buildTree());
    const byKey = Object.fromEntries(report.findings.map((f) => [f.key, f.companies.map((c) => c.id)]));

    expect(byKey["us-listed"]).toEqual(expect.arrayContaining(["fab", "scanner", "tool-a", "tool-b"]));
    expect(byKey["foreign-only"]).toEqual(expect.arrayContaining(["mem", "film-maker"]));
    expect(byKey.unlisted).toEqual(["private-optics"]);
    expect(report.findings.find((f) => f.key === "unlisted")?.severity).toBe("watch");
  });
});
