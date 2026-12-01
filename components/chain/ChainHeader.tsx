import Link from "next/link";
import type { DependencyChainView } from "@/core/presentation/view-models";
import { BookIcon } from "@/components/ui/icons";

export function ChainHeader({ view }: { view: DependencyChainView }) {
  const company = view.companies[view.rootId];
  const chokepoints = view.reports.find((r) => r.analyzerId === "single-source-chokepoints")?.findings.length ?? 0;
  const kpis = [
    { label: "Suppliers", value: view.stats.suppliers },
    { label: "Tiers", value: view.stats.depth },
    { label: "Countries", value: view.stats.countries },
    { label: "Chokepoints", value: chokepoints },
    { label: "Disclosed", value: `${Math.round((view.stats.disclosedDependencies / Math.max(1, view.stats.dependencies)) * 100)}%` },
  ];

  return (
    <header className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">{company.name}</h1>
          {company.listings.map((listing) => (
            <span key={listing.display} className="num rounded-md border border-line bg-panel px-2 py-1 text-[11px] text-ink-3">
              {listing.display}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {company.classifications.map((c) => (
            <span key={c.scheme} title={`${c.schemeName} · ${c.sector}`} className="rounded-md bg-panel px-2 py-1 text-[11px] text-ink-2">
              <span className="num mr-1.5 text-ink-4">{c.scheme}</span>
              {c.label}
            </span>
          ))}
          <Link href="/guide" className="ml-1 flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-brand hover:bg-brand-soft">
            <BookIcon className="size-3" /> How to read this
          </Link>
        </div>
      </div>

      <dl className="grid grid-cols-2 overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-5" style={{ gap: 1 }}>
        {kpis.map((kpi, index) => (
          <div key={kpi.label} className={`bg-panel px-3 py-2.5 sm:px-4 ${index === kpis.length - 1 ? "hidden sm:block" : ""}`}>
            <dd className="num text-xl font-semibold sm:text-2xl">{kpi.value}</dd>
            <dt className="mt-0.5 text-[10px] uppercase tracking-[0.12em] text-ink-4">{kpi.label}</dt>
          </div>
        ))}
      </dl>
    </header>
  );
}
