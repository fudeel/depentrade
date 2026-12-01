import { describe, expect, it } from "vitest";
import { CompanyNotFoundError } from "@/core/application/errors";
import { createApplication } from "@/core/container";
import { DependencyChainPresenter } from "@/core/presentation/DependencyChainPresenter";
import { DatasetValidator } from "./DatasetValidator";
import { seedDataset } from "./index";
import type { Dataset } from "./records";

describe("seed dataset", () => {
  it("passes every integrity check", () => {
    expect(new DatasetValidator().validate(seedDataset)).toEqual([]);
  });

  it("uses every capability it defines", () => {
    const used = new Set(seedDataset.dependencies.map((d) => d.capability));
    expect(seedDataset.capabilities.filter((c) => !used.has(c.id)).map((c) => c.id)).toEqual([]);
  });

  it("reports dangling references and duplicates", () => {
    const broken: Dataset = {
      ...seedDataset,
      dependencies: [...seedDataset.dependencies, seedDataset.dependencies[0], { ...seedDataset.dependencies[0], supplier: "ghost-corp" }],
    };
    const issues = new DatasetValidator().validate(broken);
    expect(issues.some((i) => i.includes("duplicate dependency"))).toBe(true);
    expect(issues.some((i) => i.includes('unknown supplier "ghost-corp"'))).toBe(true);
  });
});

describe("NVIDIA dependency chain", () => {
  const app = createApplication();
  const chain = app.getDependencyChain.execute({ companyId: "nvidia" });

  it("reaches the sole-source layer three tiers down", async () => {
    const { tree } = await chain;
    expect(tree.nodes().find((n) => n.company.id === "carl-zeiss-smt")?.depth).toBe(3);
    expect(tree.nodes().find((n) => n.company.id === "ajinomoto")?.depth).toBe(2);
    expect(tree.nodes().some((n) => n.expansion === "cycle" || n.expansion === "truncated")).toBe(false);
  });

  it("surfaces ASML as a chokepoint for every chipmaker", async () => {
    const { reports } = await chain;
    const asml = reports.find((r) => r.analyzerId === "single-source-chokepoints")!.findings.find((f) => f.key === "euv-lithography:asml");
    expect(asml?.subject?.id).toBe("asml");
    expect(asml?.companies.map((c) => c.id)).toEqual(["tsmc", "samsung-electronics", "sk-hynix", "micron"]);
  });

  it("ranks the foundry as the biggest mover and ASML right behind it", async () => {
    const { impact } = await chain;
    const ranked = impact.ranked().map((entry) => entry.supplierId);
    expect(ranked.slice(0, 2)).toEqual(["tsmc", "asml"]);
    expect(impact.of("tsmc")!.downside.sensitivityOf("nvidia")).toBeCloseTo(1, 5);
  });

  it("lets upside flow through constrained capabilities only", async () => {
    const { impact } = await chain;
    const hbm = impact.of("sk-hynix")!;
    const eda = impact.of("synopsys")!;
    expect(hbm.upside.sensitivityOf("nvidia") / hbm.downside.sensitivityOf("nvidia")).toBeGreaterThan(0.9);
    expect(eda.upside.sensitivityOf("nvidia") / eda.downside.sensitivityOf("nvidia")).toBeCloseTo(0.25, 2);
  });

  it("presents a serializable view model where every edge points at a placed node", async () => {
    const view = new DependencyChainPresenter().present(await chain);
    const placed = new Set(view.nodes.map((n) => n.companyId));

    expect(view.nodes.filter((n) => n.tier === 0).map((n) => n.companyId)).toEqual(["nvidia"]);
    expect(view.edges.every((e) => placed.has(e.dependentId) && placed.has(e.supplierId))).toBe(true);
    expect(Object.keys(view.impact).sort()).toEqual([...placed].filter((id) => id !== "nvidia").sort());
    expect(view.edges.every((e) => view.capabilities[e.capabilityId])).toBe(true);
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
  });

  it("fails clearly for an unknown company", async () => {
    await expect(app.getDependencyChain.execute({ companyId: "not-a-company" })).rejects.toBeInstanceOf(CompanyNotFoundError);
  });
});
