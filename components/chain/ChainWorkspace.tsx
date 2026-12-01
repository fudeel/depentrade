"use client";

import { useEffect, useMemo, useState } from "react";
import type { DependencyChainView } from "@/core/presentation/view-models";
import { ChainMap } from "./ChainMap";
import { impactsFor } from "./impact";
import { InsightCard, isComposition } from "./InsightCard";
import { Inspector } from "./Inspector";
import { Movers } from "./Movers";

/** Owns the shared selection + shock state for the map, inspector, movers and insights. */
export function ChainWorkspace({ view }: { view: DependencyChainView }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [shock, setShock] = useState(-100);

  const impacts = useMemo(() => (selectedId ? impactsFor(view, selectedId, shock) : null), [view, selectedId, shock]);
  const select = (companyId: string) => setSelectedId(companyId === view.rootId || companyId === selectedId ? null : companyId);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const lists = view.reports.filter((report) => !isComposition(report));
  const compositions = view.reports.filter(isComposition);

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
      <div className="flex min-w-0 flex-col gap-5">
        <ChainMap view={view} selectedId={selectedId} impacts={impacts} onSelect={select} />
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <Movers view={view} selectedId={selectedId} onSelect={select} />
          {lists.map((report) => (
            <InsightCard key={report.analyzerId} report={report} onSelect={select} />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {compositions.map((report) => (
            <InsightCard key={report.analyzerId} report={report} />
          ))}
        </div>
      </div>
      <Inspector
        view={view}
        selectedId={selectedId}
        shock={shock}
        impacts={impacts}
        onShock={setShock}
        onSelect={(id) => setSelectedId(id === view.rootId ? null : id)}
        onClose={() => setSelectedId(null)}
      />
    </div>
  );
}
