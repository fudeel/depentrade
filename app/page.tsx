import Link from "next/link";
import { getCoveredCompanyIds, getDependencyChainView } from "@/app/_lib/dependency-chain";
import { MiniChain } from "@/components/home/MiniChain";
import { ArrowRightIcon, NetworkIcon, PulseIcon, TagIcon } from "@/components/ui/icons";
import { formatSigned } from "@/components/ui/indicators";
import type { DependencyChainView } from "@/core/presentation/view-models";

const FEATURES = [
  { icon: NetworkIcon, title: "Map the chain", body: "Suppliers, their suppliers, and deeper." },
  { icon: PulseIcon, title: "Simulate shocks", body: "Push any supplier up or down. Watch it reach the stock." },
  { icon: TagIcon, title: "Real role, official label", body: "What a company supplies vs. how it is registered." },
];

export default async function HomePage() {
  const ids = await getCoveredCompanyIds();
  const chains = await Promise.all(ids.map((id) => getDependencyChainView(id)));
  const first = chains[0];

  return (
    <div className="mx-auto flex max-w-[1400px] flex-col gap-16 px-4 pb-24 sm:px-6">
      <section className="grid items-center gap-10 pt-16 sm:pt-24 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <h1 className="text-5xl font-semibold leading-[0.95] tracking-[-0.04em] text-balance sm:text-7xl">
            Every stock runs on someone else.
          </h1>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-ink-3">
            See the suppliers behind a company — and how a shock anywhere in the chain reaches it.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {first && (
              <Link
                href={`/companies/${first.rootId}`}
                className="flex items-center gap-2 rounded-xl bg-ink px-5 py-3 text-sm font-semibold text-bg transition hover:opacity-90"
              >
                Explore {first.companies[first.rootId].name}
                <ArrowRightIcon />
              </Link>
            )}
            <Link href="/guide" className="rounded-xl border border-line-strong px-5 py-3 text-sm font-semibold text-ink-2 transition hover:border-ink hover:text-ink">
              Guide
            </Link>
          </div>
        </div>
        {first && (
          <div className="canvas-grid rounded-3xl border border-line bg-panel p-6">
            <MiniChain view={first} width={420} height={220} />
          </div>
        )}
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, body }) => (
          <div key={title} className="flex gap-3.5 rounded-2xl border border-line bg-panel p-5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
              <Icon />
            </span>
            <div>
              <p className="font-semibold tracking-tight">{title}</p>
              <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{body}</p>
            </div>
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xl font-semibold tracking-tight">Coverage</h2>
          <span className="text-[13px] text-ink-4">Nasdaq, one company at a time</span>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {chains.map((chain) => (
            <CoverageCard key={chain.rootId} chain={chain} />
          ))}
          <div className="grid min-h-56 place-items-center rounded-2xl border border-dashed border-line-strong text-[13px] text-ink-4">
            Next company in research
          </div>
        </div>
      </section>
    </div>
  );
}

function CoverageCard({ chain }: { chain: DependencyChainView }) {
  const company = chain.companies[chain.rootId];
  const kpis = [
    { label: "Suppliers", value: chain.stats.suppliers },
    { label: "Tiers", value: chain.stats.depth },
    { label: "Countries", value: chain.stats.countries },
  ];

  return (
    <Link href={`/companies/${company.id}`} className="group flex flex-col rounded-2xl border border-line bg-panel p-5 transition hover:border-ink-3">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-2xl font-semibold tracking-tight">{company.name}</p>
          <p className="num text-[11px] text-ink-4">{company.listings.map((l) => l.display).join(" · ")}</p>
        </div>
        <span className="grid size-8 place-items-center rounded-full border border-line text-ink-3 transition group-hover:border-ink group-hover:bg-ink group-hover:text-bg">
          <ArrowRightIcon className="size-3.5" />
        </span>
      </div>

      <dl className="mt-5 flex gap-6">
        {kpis.map((kpi) => (
          <div key={kpi.label}>
            <dd className="num text-xl font-semibold">{kpi.value}</dd>
            <dt className="text-[10px] uppercase tracking-[0.12em] text-ink-4">{kpi.label}</dt>
          </div>
        ))}
      </dl>

      <ul className="mt-5 flex flex-col gap-2 border-t border-line pt-4">
        {chain.movers.slice(0, 3).map((mover) => (
          <li key={mover.companyId} className="grid grid-cols-[1fr_6rem_2.5rem] items-center gap-3 text-[13px]">
            <span className="truncate text-ink-2">{chain.companies[mover.companyId].name}</span>
            <span className="h-1.5 overflow-hidden rounded-full bg-panel-2">
              <span className="block h-full rounded-full bg-neg" style={{ width: `${mover.down * 100}%` }} />
            </span>
            <span className="num text-right text-[11px] text-neg">{formatSigned(-mover.down * 100)}</span>
          </li>
        ))}
      </ul>
    </Link>
  );
}
