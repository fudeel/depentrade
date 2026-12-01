import { describe, expect, it } from "vitest";
import { aCapability, aCompany, aDependency } from "@/core/test-support/builders";
import { Criticality } from "../dependency/Criticality";
import { SupplyGraph } from "../graph/SupplyGraph";
import { InvariantViolationError } from "../shared/errors";
import { DependencyTreeBuilder } from "../tree/DependencyTreeBuilder";
import { ImpactPropagator } from "./ImpactPropagator";
import { CriticalityWeightedPolicy } from "./TransmissionPolicy";

const policy = new CriticalityWeightedPolicy({
  weights: { critical: 1, high: 0.6, medium: 0.3, low: 0.1 },
  hopDamping: 0.5,
  unconstrainedUpside: 0.25,
});
const propagator = new ImpactPropagator(policy);

function graph(dependencies: ReturnType<typeof aDependency>[], constrained: string[] = []) {
  const companyIds = [...new Set(dependencies.flatMap((d) => [d.dependentId, d.supplierId]))];
  const capabilityIds = [...new Set(dependencies.map((d) => d.capabilityId))];
  return new SupplyGraph(
    companyIds.map((id) => aCompany(id)),
    capabilityIds.map((id) => aCapability(id, undefined, constrained.includes(id))),
    dependencies,
  );
}

describe("ImpactPropagator", () => {
  it("passes a critical sole-source shock through in full", () => {
    const g = graph([aDependency("root", "fab", "foundry", Criticality.CRITICAL)]);
    expect(propagator.profile(g, "fab", "downside").sensitivityOf("root")).toBe(1);
  });

  it("splits a shock across alternative suppliers by criticality weight", () => {
    const g = graph([
      aDependency("root", "a", "memory", Criticality.CRITICAL),
      aDependency("root", "b", "memory", Criticality.HIGH),
    ]);
    // a: weight 1 × share 1/1.6 ; b: weight 0.6 × share 0.6/1.6
    expect(propagator.profile(g, "a", "downside").sensitivityOf("root")).toBeCloseTo(1 / 1.6, 6);
    expect(propagator.profile(g, "b", "downside").sensitivityOf("root")).toBeCloseTo(0.36 / 1.6, 6);
  });

  it("damps every hop after the first", () => {
    const g = graph([
      aDependency("root", "fab", "foundry", Criticality.CRITICAL),
      aDependency("fab", "tool", "litho", Criticality.CRITICAL),
    ]);
    const profile = propagator.profile(g, "tool", "downside");
    expect(profile.sensitivityOf("fab")).toBe(1);
    expect(profile.sensitivityOf("root")).toBeCloseTo(0.5, 6);
  });

  it("combines parallel paths without exceeding 1", () => {
    const g = graph([
      aDependency("root", "a", "x", Criticality.CRITICAL),
      aDependency("root", "b", "y", Criticality.CRITICAL),
      aDependency("a", "tool", "t", Criticality.CRITICAL),
      aDependency("b", "tool", "t", Criticality.CRITICAL),
    ]);
    // two independent channels of 0.5 each → 1 − 0.5 × 0.5
    expect(propagator.profile(g, "tool", "downside").sensitivityOf("root")).toBeCloseTo(0.75, 6);
  });

  it("caps upside unless the capability is constrained", () => {
    const loose = graph([aDependency("root", "fab", "foundry", Criticality.CRITICAL)]);
    const tight = graph([aDependency("root", "fab", "foundry", Criticality.CRITICAL)], ["foundry"]);
    expect(propagator.profile(loose, "fab", "upside").sensitivityOf("root")).toBeCloseTo(0.25, 6);
    expect(propagator.profile(tight, "fab", "upside").sensitivityOf("root")).toBe(1);
  });

  it("survives cycles", () => {
    const g = graph([
      aDependency("root", "a", "x", Criticality.CRITICAL),
      aDependency("a", "b", "y", Criticality.CRITICAL),
      aDependency("b", "a", "z", Criticality.CRITICAL),
    ]);
    const value = propagator.profile(g, "b", "downside").sensitivityOf("root");
    expect(value).toBeGreaterThan(0);
    expect(value).toBeLessThanOrEqual(1);
  });

  it("assesses every supplier of a tree and ranks them", () => {
    const g = graph([
      aDependency("root", "big", "x", Criticality.CRITICAL),
      aDependency("root", "small", "y", Criticality.LOW),
    ]);
    const tree = new DependencyTreeBuilder().build(g, "root", { maxDepth: 3 });
    expect(propagator.assess(g, tree).ranked().map((s) => s.supplierId)).toEqual(["big", "small"]);
  });
});

describe("CriticalityWeightedPolicy", () => {
  it("rejects out-of-range parameters", () => {
    expect(() => new CriticalityWeightedPolicy({ ...CriticalityWeightedPolicy.DEFAULTS, hopDamping: 2 })).toThrow(InvariantViolationError);
    expect(() => new CriticalityWeightedPolicy({ ...CriticalityWeightedPolicy.DEFAULTS, weights: { critical: 1 } })).toThrow(InvariantViolationError);
  });
});
