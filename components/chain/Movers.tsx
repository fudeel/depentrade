"use client";

import { useState } from "react";
import type { DependencyChainView } from "@/core/presentation/view-models";
import { DomainDot, formatSigned } from "@/components/ui/indicators";

const INITIAL_ROWS = 10;

/** Diverging bars: how much a full outage (left) or a full boost (right) at each supplier moves the root. */
export function Movers({ view, selectedId, onSelect }: { view: DependencyChainView; selectedId: string | null; onSelect: (id: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  const domainOf = new Map(view.nodes.map((n) => [n.companyId, n.domainId]));
  const rows = showAll ? view.movers : view.movers.slice(0, INITIAL_ROWS);
  const max = Math.max(0.01, ...view.movers.map((m) => Math.max(m.down, m.up)));

  return (
    <section className="min-w-0 rounded-2xl border border-line bg-panel">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
        <h2 className="font-semibold tracking-tight">What moves {view.companies[view.rootId].name}</h2>
        <div className="flex items-center gap-3 text-[11px] text-ink-3">
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-neg" /> Outage
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-sm bg-pos" /> Boost
          </span>
        </div>
      </header>

      <ul className="p-2">
        {rows.map((mover) => (
          <li key={mover.companyId}>
            <button
              type="button"
              onClick={() => onSelect(mover.companyId)}
              className={`grid w-full grid-cols-[minmax(0,8.5rem)_2.25rem_1fr_2.25rem] items-center gap-2 rounded-lg px-3 py-1.5 text-left transition sm:grid-cols-[minmax(0,13rem)_2.5rem_1fr_2.5rem] ${
                mover.companyId === selectedId ? "bg-brand-soft" : "hover:bg-panel-2"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium">
                <DomainDot domainId={domainOf.get(mover.companyId) ?? null} className="size-1.5" />
                <span className="truncate">{view.companies[mover.companyId].name}</span>
              </span>
              <span className="num text-right text-[11px] text-neg">{formatSigned(-mover.down * 100)}</span>
              <span className="relative h-2.5" aria-hidden="true">
                <span className="absolute inset-y-0 right-1/2 rounded-l-sm bg-neg" style={{ width: `${(mover.down / max) * 50}%` }} />
                <span className="absolute inset-y-0 left-1/2 rounded-r-sm bg-pos" style={{ width: `${(mover.up / max) * 50}%` }} />
                <span className="absolute -inset-y-1 left-1/2 w-px bg-line-strong" />
              </span>
              <span className="num text-[11px] text-pos">{formatSigned(mover.up * 100)}</span>
            </button>
          </li>
        ))}
      </ul>

      {view.movers.length > INITIAL_ROWS && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="w-full border-t border-line py-2.5 text-[12px] font-medium text-ink-3 hover:text-ink"
        >
          {showAll ? "Show less" : `Show all ${view.movers.length}`}
        </button>
      )}
    </section>
  );
}
