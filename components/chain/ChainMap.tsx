"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DependencyChainView } from "@/core/presentation/view-models";
import { CursorIcon } from "@/components/ui/icons";
import { DomainDot, domainColor, formatSigned, impactColor } from "@/components/ui/indicators";
import { linksOf } from "./impact";
import { DEFAULT_LAYOUT, type NodeBox, edgePath, layoutChain } from "./layout";

const MIN_MAP_WIDTH = 760;

interface Props {
  readonly view: DependencyChainView;
  readonly selectedId: string | null;
  /** Signed impacts for the active simulation, or null when nothing is selected. */
  readonly impacts: ReadonlyMap<string, number> | null;
  readonly onSelect: (companyId: string) => void;
}

export function ChainMap({ view, selectedId, impacts, onSelect }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(MIN_MAP_WIDTH);
  const [hoverId, setHoverId] = useState<string | null>(null);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const domainOrder = useMemo(() => new Map(view.domains.map((d, i) => [d.id, i])), [view.domains]);
  const links = useMemo(() => linksOf(view), [view]);
  const layout = useMemo(() => {
    const rank = new Map(view.movers.map((m) => [m.companyId, m.down]));
    return layoutChain(
      view.nodes.map((n) => ({
        id: n.companyId,
        tier: n.tier,
        group: n.domainId ? (domainOrder.get(n.domainId) ?? 99) : -1,
        rank: rank.get(n.companyId) ?? 0,
      })),
      links,
      { ...DEFAULT_LAYOUT, width: Math.max(width, MIN_MAP_WIDTH) },
    );
  }, [view, links, width, domainOrder]);

  const neighbours = useMemo(() => {
    if (impacts || !hoverId) return null;
    const ids = new Set([hoverId]);
    for (const link of links) {
      if (link.dependentId === hoverId) ids.add(link.supplierId);
      if (link.supplierId === hoverId) ids.add(link.dependentId);
    }
    return ids;
  }, [impacts, hoverId, links]);

  const isNodeActive = (id: string) => (impacts ? (impacts.get(id) ?? 0) !== 0 : neighbours ? neighbours.has(id) : true);
  const isLinkActive = (dependentId: string, supplierId: string) =>
    impacts
      ? impacts.has(dependentId) && impacts.has(supplierId)
      : neighbours
        ? dependentId === hoverId || supplierId === hoverId
        : false;
  const dimming = impacts !== null || neighbours !== null;
  const shockSign = impacts && selectedId ? Math.sign(impacts.get(selectedId) ?? 0) : 0;

  const sortedLinks = [...links].sort(
    (a, b) => Number(isLinkActive(a.dependentId, a.supplierId)) - Number(isLinkActive(b.dependentId, b.supplierId)),
  );

  return (
    <section className="relative overflow-hidden rounded-2xl border border-line bg-panel">
      <span className="pointer-events-none absolute right-4 top-3.5 z-10 hidden items-center gap-1.5 text-[11px] text-ink-4 sm:flex">
        <CursorIcon className="size-3" />
        {impacts ? "Esc to clear" : "Click a company"}
      </span>

      <div ref={scrollRef} className="canvas-grid overflow-x-auto">
        <div className="relative" style={{ width: layout.width, height: layout.height }}>
          {layout.columns.map((column) => (
            <span
              key={column.tier}
              className="absolute top-4 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-4"
              style={{ left: column.x }}
            >
              {column.tier === 0 ? "Company" : `Tier ${column.tier}`}
            </span>
          ))}

          <svg width={layout.width} height={layout.height} className="absolute inset-0" aria-hidden="true">
            {sortedLinks.map((link) => {
              const dependent = layout.boxes.get(link.dependentId);
              const supplier = layout.boxes.get(link.supplierId);
              if (!dependent || !supplier) return null;
              const active = isLinkActive(link.dependentId, link.supplierId);
              const felt = impacts ? Math.abs(impacts.get(link.dependentId) ?? 0) / 100 : 0;
              const stroke = impacts && active ? (shockSign < 0 ? "var(--neg)" : "var(--pos)") : active ? "var(--ink-2)" : "var(--line-strong)";
              return (
                <path
                  key={link.key}
                  d={edgePath(dependent, supplier)}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={0.6 + link.rank * 0.45 + (impacts && active ? 0.6 : 0)}
                  strokeOpacity={dimming ? (active ? (impacts ? 0.35 + 0.65 * felt : 0.9) : 0.12) : 0.55}
                  className={impacts && active ? "edge-flow" : undefined}
                />
              );
            })}
          </svg>

          {layout.groups.map((group) => {
            const domain = view.domains[group.group];
            return domain ? (
              <span
                key={group.group}
                className="absolute flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-ink-4"
                style={{ left: group.x + 2, top: group.y + 2 }}
              >
                <DomainDot domainId={domain.id} className="size-1.5" />
                {domain.label}
              </span>
            ) : null;
          })}

          {view.nodes.map((node) => {
            const box = layout.boxes.get(node.companyId);
            if (!box) return null;
            const company = view.companies[node.companyId];
            const impact = impacts?.get(node.companyId) ?? 0;
            const props = {
              box,
              name: company.name,
              ticker: company.listings.find((l) => l.isUnitedStates)?.display ?? company.listings[0]?.display ?? null,
              domainId: node.domainId,
              impact: impacts ? impact : null,
              selected: selectedId === node.companyId,
              dimmed: dimming && !isNodeActive(node.companyId),
              onClick: () => onSelect(node.companyId),
              onHover: (hovering: boolean) => setHoverId(hovering ? node.companyId : null),
            };
            return node.tier === 0 ? <RootNode key={node.companyId} {...props} /> : <SupplierNode key={node.companyId} {...props} />;
          })}
        </div>
      </div>
    </section>
  );
}

interface NodeProps {
  readonly box: NodeBox;
  readonly name: string;
  readonly ticker: string | null;
  readonly domainId: string | null;
  readonly impact: number | null;
  readonly selected: boolean;
  readonly dimmed: boolean;
  readonly onClick: () => void;
  readonly onHover: (hovering: boolean) => void;
}

function tint(impact: number | null): string | undefined {
  if (impact === null || Math.round(impact) === 0) return undefined;
  const color = impact < 0 ? "var(--neg)" : "var(--pos)";
  return `color-mix(in oklab, ${color} ${Math.min(60, 8 + Math.abs(impact) * 0.5)}%, var(--panel))`;
}

function SupplierNode({ box, name, domainId, impact, selected, dimmed, onClick, onHover }: NodeProps) {
  const showValue = impact !== null && Math.round(impact) !== 0;
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
      aria-pressed={selected}
      aria-label={name}
      className={`absolute flex items-center gap-2 rounded-lg border bg-panel pl-2 pr-1.5 text-left shadow-[0_1px_0_rgba(0,0,0,0.03)] transition-[opacity,box-shadow,border-color] duration-200 hover:border-ink-3 ${
        selected ? "border-ink ring-2 ring-ink/15" : "border-line"
      } ${dimmed ? "opacity-30" : "opacity-100"}`}
      style={{ left: box.x, top: box.y, width: box.width, height: box.height, background: tint(impact) }}
    >
      <span aria-hidden="true" className="h-3.5 w-[3px] shrink-0 rounded-full" style={{ background: domainColor(domainId) }} />
      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium leading-none">{name}</span>
      {showValue && (
        <span className="num shrink-0 rounded px-1 text-[11px] font-semibold" style={{ color: impactColor(impact!) }}>
          {formatSigned(impact!)}
        </span>
      )}
    </button>
  );
}

function RootNode({ box, name, ticker, impact, selected, onClick, onHover }: NodeProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      aria-label={`${name} — clear selection`}
      className={`absolute flex flex-col justify-between rounded-xl border-2 bg-ink p-3 text-left text-bg transition ${selected ? "border-brand" : "border-ink"}`}
      style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-[15px] font-semibold tracking-tight">{name}</span>
        {ticker && <span className="num text-[10px] opacity-60">{ticker.split(":")[1]}</span>}
      </span>
      {impact !== null ? (
        <span className="num text-[28px] font-semibold leading-none" style={{ color: Math.round(impact) === 0 ? undefined : impact < 0 ? "var(--neg)" : "var(--pos)" }}>
          {formatSigned(impact)}
        </span>
      ) : (
        <span className="text-[11px] opacity-60">Impact score</span>
      )}
    </button>
  );
}
