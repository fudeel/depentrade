/**
 * Pure layered layout for the chain map: one column per tier (root on the
 * left), tier 1 grouped by capability domain, deeper tiers placed next to the
 * companies that depend on them (barycenter heuristic) to limit crossings.
 */

export interface LayoutNode {
  readonly id: string;
  readonly tier: number;
  /** Group order within tier 1 (capability domain); lower first. */
  readonly group: number;
  /** Tie-breaker within a group; higher first. */
  readonly rank: number;
}

export interface LayoutEdge {
  readonly dependentId: string;
  readonly supplierId: string;
}

export interface LayoutOptions {
  readonly width: number;
  readonly nodeWidth: number;
  readonly nodeHeight: number;
  readonly rootWidth: number;
  readonly rootHeight: number;
  readonly rowGap: number;
  /** Extra space before each tier-1 group after the first. */
  readonly groupGap: number;
  /** Height reserved for a group's label. */
  readonly groupLabel: number;
  readonly minColumnGap: number;
  readonly padX: number;
  readonly padTop: number;
  readonly padBottom: number;
}

export const DEFAULT_LAYOUT: Omit<LayoutOptions, "width"> = {
  nodeWidth: 156,
  nodeHeight: 30,
  rootWidth: 156,
  rootHeight: 92,
  rowGap: 6,
  groupGap: 10,
  groupLabel: 18,
  minColumnGap: 44,
  padX: 18,
  padTop: 44,
  padBottom: 24,
};

export interface NodeBox {
  readonly id: string;
  readonly tier: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface GroupMarker {
  readonly group: number;
  readonly x: number;
  readonly y: number;
}

export interface ColumnMarker {
  readonly tier: number;
  readonly x: number;
  readonly width: number;
}

export interface ChainLayout {
  readonly boxes: ReadonlyMap<string, NodeBox>;
  readonly groups: readonly GroupMarker[];
  readonly columns: readonly ColumnMarker[];
  readonly width: number;
  readonly height: number;
}

export function layoutChain(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], o: LayoutOptions): ChainLayout {
  const maxTier = nodes.reduce((max, node) => Math.max(max, node.tier), 0);
  const available = o.width - 2 * o.padX - o.rootWidth - maxTier * o.nodeWidth;
  const gap = maxTier > 0 ? Math.max(o.minColumnGap, available / maxTier) : 0;
  const columnX = (tier: number) => (tier === 0 ? o.padX : o.padX + o.rootWidth + gap + (tier - 1) * (o.nodeWidth + gap));
  const columnWidth = (tier: number) => (tier === 0 ? o.rootWidth : o.nodeWidth);

  const dependentsOf = new Map<string, string[]>();
  for (const edge of edges) {
    dependentsOf.set(edge.supplierId, [...(dependentsOf.get(edge.supplierId) ?? []), edge.dependentId]);
  }
  const byTier = new Map<number, LayoutNode[]>();
  for (const node of nodes) byTier.set(node.tier, [...(byTier.get(node.tier) ?? []), node]);

  const boxes = new Map<string, NodeBox>();
  const groups: GroupMarker[] = [];
  const place = (node: LayoutNode, y: number) =>
    boxes.set(node.id, { id: node.id, tier: node.tier, x: columnX(node.tier), y, width: columnWidth(node.tier), height: o.nodeHeight });

  // Tier 1: grouped by domain.
  let cursor = o.padTop;
  let lastGroup: number | null = null;
  const tierOne = [...(byTier.get(1) ?? [])].sort((a, b) => a.group - b.group || b.rank - a.rank || a.id.localeCompare(b.id));
  for (const node of tierOne) {
    if (node.group !== lastGroup) {
      if (lastGroup !== null) cursor += o.groupGap;
      groups.push({ group: node.group, x: columnX(1), y: cursor });
      cursor += o.groupLabel;
      lastGroup = node.group;
    }
    place(node, cursor);
    cursor += o.nodeHeight + o.rowGap;
  }

  // Deeper tiers: as close as possible to the companies that depend on them.
  for (let tier = 2; tier <= maxTier; tier++) {
    const ordered = (byTier.get(tier) ?? [])
      .map((node) => {
        const centers = (dependentsOf.get(node.id) ?? [])
          .map((id) => boxes.get(id))
          .filter((box): box is NodeBox => box !== undefined && box.tier < tier)
          .map((box) => box.y + box.height / 2);
        const barycenter = centers.length > 0 ? centers.reduce((sum, y) => sum + y, 0) / centers.length : Infinity;
        return { node, barycenter };
      })
      .sort((a, b) => a.barycenter - b.barycenter || a.node.group - b.node.group || b.node.rank - a.node.rank);

    let columnCursor = o.padTop;
    for (const { node, barycenter } of ordered) {
      const desired = Number.isFinite(barycenter) ? barycenter - o.nodeHeight / 2 : columnCursor;
      const y = Math.max(desired, columnCursor);
      place(node, y);
      columnCursor = y + o.nodeHeight + o.rowGap;
    }
  }

  // Root: top-aligned so it is visible without scrolling; edges fan out below it.
  for (const root of byTier.get(0) ?? []) {
    boxes.set(root.id, { id: root.id, tier: 0, x: columnX(0), y: o.padTop + o.groupLabel, width: o.rootWidth, height: o.rootHeight });
  }

  const contentRight = columnX(maxTier) + columnWidth(maxTier) + o.padX;
  const contentBottom = [...boxes.values()].reduce((max, b) => Math.max(max, b.y + b.height), o.padTop) + o.padBottom;

  return {
    boxes,
    groups,
    columns: Array.from({ length: maxTier + 1 }, (_, tier) => ({ tier, x: columnX(tier), width: columnWidth(tier) })),
    width: Math.max(o.width, contentRight),
    height: contentBottom,
  };
}

/** Smooth curve from the dependent's right edge to the supplier's left edge. */
export function edgePath(dependent: NodeBox, supplier: NodeBox): string {
  const x1 = dependent.x + dependent.width;
  const y1 = dependent.y + dependent.height / 2;
  const y2 = supplier.y + supplier.height / 2;
  if (supplier.x > x1) {
    const x2 = supplier.x;
    const dx = Math.max(24, (x2 - x1) / 2);
    return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
  }
  // Same or earlier column: loop out on the right-hand side.
  const x2 = supplier.x + supplier.width;
  const xr = Math.max(x1, x2) + 28;
  return `M${x1},${y1} C${xr},${y1} ${xr},${y2} ${x2},${y2}`;
}
