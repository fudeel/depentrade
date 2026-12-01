import type { DependencyChainView } from "@/core/presentation/view-models";
import { domainColor } from "@/components/ui/indicators";

/** Decorative thumbnail of a chain, drawn from the real nodes and edges. */
export function MiniChain({ view, width = 320, height = 140 }: { view: DependencyChainView; width?: number; height?: number }) {
  const maxTier = Math.max(1, ...view.nodes.map((n) => n.tier));
  const pad = 14;
  const byTier = new Map<number, string[]>();
  for (const node of view.nodes) byTier.set(node.tier, [...(byTier.get(node.tier) ?? []), node.companyId]);

  const position = new Map<string, { x: number; y: number }>();
  for (const [tier, ids] of byTier) {
    const x = pad + (tier / maxTier) * (width - 2 * pad);
    ids.forEach((id, index) => {
      const y = ids.length === 1 ? height / 2 : pad + (index / (ids.length - 1)) * (height - 2 * pad);
      position.set(id, { x, y });
    });
  }
  const domainOf = new Map(view.nodes.map((n) => [n.companyId, n.domainId]));

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" aria-hidden="true">
      {view.edges.map((edge) => {
        const a = position.get(edge.dependentId);
        const b = position.get(edge.supplierId);
        if (!a || !b) return null;
        const mid = (a.x + b.x) / 2;
        return (
          <path
            key={edge.id}
            d={`M${a.x},${a.y} C${mid},${a.y} ${mid},${b.y} ${b.x},${b.y}`}
            fill="none"
            stroke="var(--line-strong)"
            strokeWidth={edge.criticality.rank >= 4 ? 1 : 0.6}
            strokeOpacity={edge.criticality.rank >= 4 ? 0.9 : 0.5}
          />
        );
      })}
      {[...position.entries()].map(([id, { x, y }]) =>
        id === view.rootId ? (
          <circle key={id} cx={x} cy={y} r={6} fill="var(--ink)" stroke="var(--panel)" strokeWidth={2} />
        ) : (
          <circle key={id} cx={x} cy={y} r={2.6} fill={domainColor(domainOf.get(id) ?? null)} />
        ),
      )}
    </svg>
  );
}
