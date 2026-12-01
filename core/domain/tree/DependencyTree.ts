import type { Company } from "../company/Company";
import type { Dependency } from "../dependency/Dependency";
import type { CapabilityBranch, CompanyNode } from "./CompanyNode";

export interface TreeVisit {
  readonly node: CompanyNode;
  readonly parent?: CompanyNode;
  readonly branch?: CapabilityBranch;
}

/** A root company and everything it depends on, grouped by capability at every level. */
export class DependencyTree {
  constructor(
    readonly root: CompanyNode,
    readonly maxDepth: number,
  ) {}

  /** Depth-first, pre-order traversal in display order. */
  *traverse(): Generator<TreeVisit> {
    const stack: TreeVisit[] = [{ node: this.root }];
    while (stack.length > 0) {
      const visit = stack.pop()!;
      yield visit;
      const children: TreeVisit[] = visit.node.branches.flatMap((branch) =>
        branch.nodes.map((node) => ({ node, parent: visit.node, branch })),
      );
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
      }
    }
  }

  /** All nodes in display order (computed once; the tree is immutable). */
  nodes(): readonly CompanyNode[] {
    this.cachedNodes ??= [...this.traverse()].map((visit) => visit.node);
    return this.cachedNodes;
  }

  private cachedNodes?: readonly CompanyNode[];

  /** Nodes whose suppliers are listed. Each company is expanded at most once. */
  expandedNodes(): readonly CompanyNode[] {
    return this.nodes().filter((node) => node.expansion === "expanded");
  }

  /** Unique companies in the tree, excluding the root, in first-seen order. */
  suppliers(): readonly Company[] {
    const unique = new Map<string, Company>();
    for (const node of this.nodes()) {
      if (!node.isRoot && node.company.id !== this.root.company.id) {
        unique.set(node.company.id, node.company);
      }
    }
    return [...unique.values()];
  }

  /** Unique dependency edges present in the tree. */
  dependencies(): readonly Dependency[] {
    const unique = new Map<string, Dependency>();
    for (const node of this.nodes()) {
      if (node.incoming) {
        unique.set(node.incoming.id, node.incoming);
      }
    }
    return [...unique.values()];
  }

  /** Every edge in the tree that points at `companyId` (one per dependent and capability). */
  dependenciesOn(companyId: string): readonly Dependency[] {
    return this.dependencies().filter((dependency) => dependency.supplierId === companyId);
  }

  /** Deepest node depth reached. */
  get depth(): number {
    return this.nodes().reduce((max, node) => Math.max(max, node.depth), 0);
  }
}
