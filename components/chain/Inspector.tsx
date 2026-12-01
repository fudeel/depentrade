"use client";

import Link from "next/link";
import type { DependencyChainView } from "@/core/presentation/view-models";
import { ArrowRightIcon, CloseIcon, PulseIcon } from "@/components/ui/icons";
import { CriticalityBars, DomainDot, EvidenceDot, formatSigned, impactColor } from "@/components/ui/indicators";
import { ShockControl } from "./ShockControl";

interface Props {
  readonly view: DependencyChainView;
  readonly selectedId: string | null;
  readonly shock: number;
  readonly impacts: ReadonlyMap<string, number> | null;
  readonly onShock: (value: number) => void;
  readonly onSelect: (companyId: string) => void;
  readonly onClose: () => void;
}

/** Side panel on desktop, bottom sheet on mobile. */
export function Inspector({ view, selectedId, shock, impacts, onShock, onSelect, onClose }: Props) {
  return (
    <aside
      aria-label="Inspector"
      className={`${
        selectedId
          ? "fixed inset-x-0 bottom-0 z-40 max-h-[78vh] overflow-y-auto rounded-t-2xl border-t border-line shadow-[0_-12px_40px_rgba(0,0,0,0.18)]"
          : "hidden"
      } bg-panel sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[380px] sm:rounded-2xl sm:border xl:sticky xl:right-auto xl:bottom-auto xl:top-[72px] xl:z-auto xl:block xl:w-auto xl:max-h-[calc(100vh-88px)] xl:overflow-y-auto xl:shadow-none`}
    >
      {selectedId && impacts ? (
        <Selected view={view} companyId={selectedId} shock={shock} impacts={impacts} onShock={onShock} onSelect={onSelect} onClose={onClose} />
      ) : (
        <Overview view={view} onSelect={onSelect} />
      )}
    </aside>
  );
}

function Overview({ view, onSelect }: { view: DependencyChainView; onSelect: (id: string) => void }) {
  return (
    <div className="flex flex-col gap-6 p-5">
      <div className="flex items-center gap-3">
        <span className="grid size-9 place-items-center rounded-xl bg-brand-soft text-brand">
          <PulseIcon />
        </span>
        <div>
          <p className="font-semibold tracking-tight">Simulate a shock</p>
          <p className="text-[13px] text-ink-3">Pick any company on the map.</p>
        </div>
      </div>

      <div>
        <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.12em] text-ink-4">Biggest movers</p>
        <ul className="flex flex-col gap-1">
          {view.movers.slice(0, 5).map((mover) => (
            <li key={mover.companyId}>
              <button
                type="button"
                onClick={() => onSelect(mover.companyId)}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] transition hover:bg-panel-2"
              >
                <span className="font-medium">{view.companies[mover.companyId].name}</span>
                <span className="num text-xs text-neg">{formatSigned(-mover.down * 100)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <Legend />

      <Link href="/guide#impact" className="flex items-center gap-1.5 text-[13px] font-medium text-brand hover:underline">
        How impact works <ArrowRightIcon className="size-3.5" />
      </Link>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-panel-2 p-3.5 text-[11px] text-ink-3">
      <div>
        <div className="h-1.5 rounded-full" style={{ background: "linear-gradient(90deg, var(--neg), var(--line-strong), var(--pos))" }} />
        <div className="mt-1 flex justify-between">
          <span>Hurts</span>
          <span>Helps</span>
        </div>
      </div>
      <div className="flex items-center justify-between">
        <span>Criticality</span>
        <span className="flex items-center gap-2">
          <CriticalityBars rank={2} label="Medium" />
          <CriticalityBars rank={3} label="High" />
          <CriticalityBars rank={4} label="Critical" />
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span>Evidence</span>
        <span className="flex items-center gap-2.5">
          <EvidenceDot id="disclosed" label="Disclosed" />
          <EvidenceDot id="reported" label="Reported" />
          <EvidenceDot id="inferred" label="Inferred" />
        </span>
      </div>
    </div>
  );
}

interface SelectedProps {
  readonly view: DependencyChainView;
  readonly companyId: string;
  readonly shock: number;
  readonly impacts: ReadonlyMap<string, number>;
  readonly onShock: (value: number) => void;
  readonly onSelect: (companyId: string) => void;
  readonly onClose: () => void;
}

function Selected({ view, companyId, shock, impacts, onShock, onSelect, onClose }: SelectedProps) {
  const company = view.companies[companyId];
  const root = view.companies[view.rootId];
  const node = view.nodes.find((n) => n.companyId === companyId);
  const roles = view.edges.filter((edge) => edge.supplierId === companyId);
  const rootImpact = impacts.get(view.rootId) ?? 0;
  const ripple = [...impacts.entries()]
    .filter(([id, value]) => id !== companyId && id !== view.rootId && Math.round(value) !== 0)
    .sort(([, a], [, b]) => Math.abs(b) - Math.abs(a));
  const upside = shock > 0;

  return (
    <div className="flex flex-col">
      <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-line bg-panel/95 px-5 pb-4 pt-5 backdrop-blur">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <DomainDot domainId={node?.domainId ?? null} />
            <h2 className="truncate text-lg font-semibold tracking-tight">{company.name}</h2>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-3">
            {company.listings.length > 0 ? (
              company.listings.map((l) => (
                <span key={l.display} className="num" title={l.exchangeName}>
                  {l.display}
                </span>
              ))
            ) : (
              <span className="rounded bg-panel-2 px-1.5 py-0.5">Private</span>
            )}
            <span className="text-ink-4">·</span>
            <span title={company.country.name}>{company.country.code}</span>
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-panel-2 hover:text-ink">
          <CloseIcon />
        </button>
      </header>

      <div className="flex flex-col gap-5 p-5">
        <ShockControl value={shock} onChange={onShock} />

        <div className="rounded-xl border border-line p-4">
          <div className="flex items-end justify-between">
            <span className="text-[13px] font-medium text-ink-2">{root.name}</span>
            <span className="num text-4xl font-semibold leading-none" style={{ color: impactColor(rootImpact) }}>
              {formatSigned(rootImpact)}
            </span>
          </div>
          <ImpactMeter value={rootImpact} />
          {ripple.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {ripple.map(([id, value]) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => onSelect(id)}
                    className="flex items-center gap-1.5 rounded-md bg-panel-2 px-2 py-1 text-[11px] text-ink-2 hover:text-ink"
                  >
                    {view.companies[id].name}
                    <span className="num font-semibold" style={{ color: impactColor(value) }}>
                      {formatSigned(value)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <ul className="flex flex-col gap-3">
          {groupByCapability(roles).map(({ capabilityId, edges }) => {
            const capability = view.capabilities[capabilityId];
            return (
              <li key={capabilityId} className="rounded-xl bg-panel-2 p-3">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  <DomainDot domainId={capability.domainId} className="size-1.5" />
                  <span className="truncate">{capability.name}</span>
                </div>
                <ul className="mt-1.5 flex flex-col gap-1 pl-3.5">
                  {edges.map((edge) => (
                    <li key={edge.id} className="flex items-center justify-between gap-2 text-[12px] text-ink-3">
                      <span className="truncate">→ {view.companies[edge.dependentId].name}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        <CriticalityBars rank={edge.criticality.rank} label={edge.criticality.label} />
                        <EvidenceDot id={edge.evidence.id} label={edge.evidence.label} />
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 grid gap-1 pl-3.5 text-[12px]">
                  <span className={`flex gap-1.5 ${upside ? "text-pos" : "text-ink-4"}`}>
                    <span aria-hidden="true">▲</span>
                    {capability.upside}
                  </span>
                  <span className={`flex gap-1.5 ${upside ? "text-ink-4" : "text-neg"}`}>
                    <span aria-hidden="true">▼</span>
                    {capability.downside}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>

        {company.classifications.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {company.classifications.map((c) => (
              <span key={c.scheme} title={`${c.schemeName} · ${c.sector}`} className="rounded-md border border-line px-2 py-1 text-[11px] text-ink-2">
                <span className="num mr-1.5 text-ink-4">{c.scheme}</span>
                {c.label}
              </span>
            ))}
          </div>
        )}

        <details className="group text-[13px]">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-ink-3 hover:text-ink">
            <span className="transition group-open:rotate-90">›</span> Details &amp; sources
          </summary>
          <div className="mt-3 flex flex-col gap-3 leading-relaxed text-ink-2">
            <p>{company.summary}</p>
            {company.ownership && <p className="text-ink-3">{company.ownership}</p>}
            {roles.map((edge) => (
              <div key={edge.id} className="border-l-2 border-line pl-3">
                <p>{edge.rationale}</p>
                <p className="mt-1 text-[11px] text-ink-4">{edge.evidence.source}</p>
              </div>
            ))}
          </div>
        </details>
      </div>
    </div>
  );
}

function groupByCapability<T extends { capabilityId: string }>(edges: readonly T[]): { capabilityId: string; edges: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const edge of edges) groups.set(edge.capabilityId, [...(groups.get(edge.capabilityId) ?? []), edge]);
  return [...groups.entries()].map(([capabilityId, grouped]) => ({ capabilityId, edges: grouped }));
}

/** Diverging bar from the centre: left = hurt, right = helped. */
function ImpactMeter({ value }: { value: number }) {
  const width = `${Math.min(Math.abs(value), 100) / 2}%`;
  return (
    <div className="relative mt-3 h-1.5 rounded-full bg-panel-2" aria-hidden="true">
      <span className="absolute left-1/2 top-[-3px] h-3 w-px bg-line-strong" />
      <span
        className="absolute top-0 h-full rounded-full transition-all duration-300"
        style={{ width, background: impactColor(value), ...(value < 0 ? { right: "50%" } : { left: "50%" }) }}
      />
    </div>
  );
}
