import { describe, expect, it } from "vitest";
import { aCapability, aCompany, aDependency } from "@/core/test-support/builders";
import { CapabilityDomain } from "../capability/CapabilityDomain";
import { Criticality } from "../dependency/Criticality";
import { SupplyGraph } from "../graph/SupplyGraph";
import { InvariantViolationError } from "../shared/errors";
import type { CompanyNode } from "./CompanyNode";
import { DependencyTreeBuilder } from "./DependencyTreeBuilder";

const builder = new DependencyTreeBuilder();

function graphOf(companyIds: string[], dependencies: ReturnType<typeof aDependency>[]) {
  const capabilityIds = [...new Set(dependencies.map((d) => d.capabilityId))];
  return new SupplyGraph(companyIds.map((id) => aCompany(id)), capabilityIds.map((id) => aCapability(id)), dependencies);
}

function findNode(root: CompanyNode, companyId: string, depth: number): CompanyNode | undefined {
  if (root.company.id === companyId && root.depth === depth) return root;
  for (const child of root.children()) {
    const found = findNode(child, companyId, depth);
    if (found) return found;
  }
  return undefined;
}

describe("DependencyTreeBuilder", () => {
  it("groups direct suppliers by capability", () => {
    const graph = graphOf(
      ["root", "foundry-a", "foundry-b", "memory"],
      [
        aDependency("root", "foundry-a", "foundry"),
        aDependency("root", "foundry-b", "foundry"),
        aDependency("root", "memory", "memory"),
      ],
    );

    const tree = builder.build(graph, "root", { maxDepth: 3 });

    expect(tree.root.expansion).toBe("expanded");
    expect(tree.root.branches.map((b) => [b.capability.id, b.nodes.map((n) => n.company.id)])).toEqual([
      ["foundry", ["foundry-a", "foundry-b"]],
      ["memory", ["memory"]],
    ]);
    expect(tree.root.branches[1].isSingleSourced).toBe(true);
  });

  it("expands a shared supplier once, at its shallowest depth, and references it elsewhere", () => {
    // root -> fab -> tool ; root -> memory -> tool ; tool -> optics
    const graph = graphOf(
      ["root", "fab", "memory", "tool", "optics"],
      [
        aDependency("root", "fab", "foundry"),
        aDependency("root", "memory", "memory"),
        aDependency("fab", "tool", "litho"),
        aDependency("memory", "tool", "litho"),
        aDependency("tool", "optics", "optics"),
      ],
    );

    const tree = builder.build(graph, "root", { maxDepth: 5 });
    const toolNodes = tree.nodes().filter((n) => n.company.id === "tool");

    expect(toolNodes.map((n) => n.expansion)).toEqual(["expanded", "reference"]);
    expect(tree.expandedNodes().filter((n) => n.company.id === "tool")).toHaveLength(1);
    expect(findNode(tree.root, "optics", 3)?.expansion).toBe("leaf");
  });

  it("prefers the shallowest occurrence even when a deeper one is visited first", () => {
    // root -> a -> shared ; root -> shared  (shared is at depth 1 and 2)
    const graph = graphOf(
      ["root", "a", "shared", "leaf"],
      [
        aDependency("root", "a", "alpha"),
        aDependency("a", "shared", "beta"),
        aDependency("root", "shared", "gamma"),
        aDependency("shared", "leaf", "delta"),
      ],
    );

    const tree = builder.build(graph, "root", { maxDepth: 4 });

    expect(findNode(tree.root, "shared", 2)?.expansion).toBe("reference");
    expect(findNode(tree.root, "shared", 1)?.expansion).toBe("expanded");
  });

  it("marks cycles instead of recursing forever", () => {
    const graph = graphOf(["root", "a", "b"], [
      aDependency("root", "a", "x"),
      aDependency("a", "b", "y"),
      aDependency("b", "a", "z"),
    ]);

    const tree = builder.build(graph, "root", { maxDepth: 10 });

    expect(findNode(tree.root, "a", 3)?.expansion).toBe("cycle");
  });

  it("truncates at the maximum depth but still reports that suppliers exist", () => {
    const graph = graphOf(["root", "a", "b"], [aDependency("root", "a", "x"), aDependency("a", "b", "y")]);

    const tree = builder.build(graph, "root", { maxDepth: 1 });

    expect(findNode(tree.root, "a", 1)?.expansion).toBe("truncated");
    expect(tree.depth).toBe(1);
  });

  it("orders branches by capability domain and suppliers by criticality", () => {
    const companies = ["root", "logistics", "low", "critical"].map((id) => aCompany(id));
    const capabilities = [aCapability("shipping", CapabilityDomain.LOGISTICS), aCapability("design-tools", CapabilityDomain.DESIGN)];
    const graph = new SupplyGraph(companies, capabilities, [
      aDependency("root", "logistics", "shipping"),
      aDependency("root", "low", "design-tools", Criticality.LOW),
      aDependency("root", "critical", "design-tools", Criticality.CRITICAL),
    ]);

    const tree = builder.build(graph, "root", { maxDepth: 2 });

    expect(tree.root.branches.map((b) => b.capability.id)).toEqual(["design-tools", "shipping"]);
    expect(tree.root.branches[0].nodes.map((n) => n.company.id)).toEqual(["critical", "low"]);
    expect(tree.root.branches[0].highestCriticality).toBe(Criticality.CRITICAL);
  });

  it("rejects an invalid depth and an unknown root", () => {
    const graph = graphOf(["root"], []);
    expect(() => builder.build(graph, "root", { maxDepth: -1 })).toThrow(InvariantViolationError);
    expect(() => builder.build(graph, "missing", { maxDepth: 1 })).toThrow(InvariantViolationError);
  });
});
