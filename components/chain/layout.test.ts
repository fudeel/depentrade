import { describe, expect, it } from "vitest";
import { createApplication } from "@/core/container";
import { DependencyChainPresenter } from "@/core/presentation/DependencyChainPresenter";
import { impactsFor, linksOf } from "./impact";
import { DEFAULT_LAYOUT, edgePath, layoutChain } from "./layout";

const view = new DependencyChainPresenter().present(await createApplication().getDependencyChain.execute({ companyId: "nvidia" }));
const domainOrder = new Map(view.domains.map((d, i) => [d.id, i]));
const nodes = view.nodes.map((n) => ({ id: n.companyId, tier: n.tier, group: n.domainId ? domainOrder.get(n.domainId)! : -1, rank: 0 }));

describe("layoutChain", () => {
  const layout = layoutChain(nodes, linksOf(view), { ...DEFAULT_LAYOUT, width: 1000 });

  it("places every company, one column per tier, root first", () => {
    expect(layout.boxes.size).toBe(view.nodes.length);
    const xs = layout.columns.map((c) => c.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    for (const node of view.nodes) {
      expect(layout.boxes.get(node.companyId)!.x).toBe(layout.columns[node.tier].x);
    }
  });

  it("never overlaps two boxes in the same column", () => {
    for (const column of layout.columns) {
      const boxes = [...layout.boxes.values()].filter((b) => b.tier === column.tier).sort((a, b) => a.y - b.y);
      boxes.slice(1).forEach((box, i) => expect(box.y).toBeGreaterThanOrEqual(boxes[i].y + boxes[i].height));
    }
  });

  it("widens beyond the container instead of squashing columns", () => {
    const narrow = layoutChain(nodes, linksOf(view), { ...DEFAULT_LAYOUT, width: 300 });
    expect(narrow.width).toBeGreaterThan(300);
  });

  it("draws edges from the dependent's right side to the supplier's left side", () => {
    const root = layout.boxes.get("nvidia")!;
    const tsmc = layout.boxes.get("tsmc")!;
    expect(edgePath(root, tsmc).startsWith(`M${root.x + root.width},`)).toBe(true);
  });
});

describe("impactsFor", () => {
  it("uses the downside profile for negative shocks and scales linearly", () => {
    const half = impactsFor(view, "asml", -50);
    const full = impactsFor(view, "asml", -100);
    expect(half.get("asml")).toBe(-50);
    expect(full.get("nvidia")!).toBeCloseTo(2 * half.get("nvidia")!, 6);
    expect(full.get("nvidia")!).toBeLessThan(0);
  });

  it("uses the upside profile for positive shocks", () => {
    const up = impactsFor(view, "asml", 100).get("nvidia")!;
    const down = impactsFor(view, "asml", -100).get("nvidia")!;
    expect(up).toBeGreaterThan(0);
    expect(up).toBeLessThan(Math.abs(down));
  });
});
