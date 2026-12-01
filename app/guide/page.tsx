import type { Metadata } from "next";
import Link from "next/link";
import { getCoveredCompanyIds, getDependencyChainView, getMethodologyView } from "@/app/_lib/dependency-chain";
import { PriceForecastPanel } from "@/components/chain/PriceForecast";
import { Formula, GuideSection, GuideToc, MapIllustration, Points, type TocItem } from "@/components/guide/GuideBlocks";
import { CriticalityBars, DomainDot, EvidenceDot, formatSigned } from "@/components/ui/indicators";
import type { DependencyChainView, MethodologyView, PriceForecastView } from "@/core/presentation/view-models";

export const metadata: Metadata = {
  title: "Guide",
  description: "How to read the chain map, how impact is simulated, how to read the price forecast, and where the data comes from.",
};

const TOC: readonly TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "map", label: "Reading the map" },
  { id: "impact", label: "Simulating a shock" },
  { id: "model", label: "How the score works" },
  { id: "capabilities", label: "Capabilities" },
  { id: "levels", label: "Criticality & evidence" },
  { id: "registration", label: "Official registration" },
  { id: "insights", label: "Insights" },
  { id: "forecast", label: "Price forecast" },
  { id: "data", label: "Data & limits" },
];

export default async function GuidePage() {
  const [methodology, ids] = await Promise.all([getMethodologyView(), getCoveredCompanyIds()]);
  const example = ids[0] ? await getDependencyChainView(ids[0]) : null;

  return (
    <div className="mx-auto grid max-w-[1200px] gap-10 px-4 pb-24 pt-10 sm:px-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-16 lg:pt-14">
      <aside>
        <GuideToc items={TOC} />
      </aside>

      <article className="flex max-w-3xl flex-col gap-12">
        <GuideSection
          id="overview"
          title="Overview"
          lead="Depentrade maps what a company depends on — its suppliers, their suppliers and deeper — and estimates how a change at any of them reaches the company."
        >
          <p>
            Every link records <strong className="text-ink">what</strong> is supplied (the capability), <strong className="text-ink">how critical</strong> it
            is, and <strong className="text-ink">how well it is evidenced</strong>. Every company also keeps the industry codes it is officially registered
            under, which often hide the role it really plays.
          </p>
          <p>The aim is a foundation for analysis and for portfolios built around a real supply chain, not around sector labels.</p>
        </GuideSection>

        <GuideSection id="map" title="Reading the map" lead="The company sits on the left. Each column to the right is one tier further up its supply chain.">
          <MapIllustration />
          <Points
            items={[
              { term: "Tiers", text: "Tier 1 are direct suppliers; tier 2 supply tier 1; and so on. A company used by several branches appears once, at its closest tier." },
              { term: "Colour stripe", text: "The role of the company's most important link. Tier-1 companies are grouped by that role." },
              { term: "Lines", text: "One line per supplier relationship. Thicker means more critical." },
              { term: "Hover", text: "Highlights a company's direct suppliers and customers in the chain." },
              { term: "Click", text: "Selects the company and simulates a shock at it. Click again, click the company card, or press Esc to clear." },
            ]}
          />
        </GuideSection>

        <GuideSection id="impact" title="Simulating a shock" lead="Pick a supplier, set a shock, and see how much of it reaches the company.">
          <Points
            items={[
              { term: "Shock (−100…+100)", text: "Share of that supplier's relevant capacity lost or gained. −100 is a full outage; +100 is a doubling or a major breakthrough." },
              {
                term: "Impact score",
                text: (
                  <>
                    Roughly the share of the company&apos;s output exposed to that shock, from −100 to +100. It is a relative index for comparing risks — not a
                    forecast of revenue or share price. The separate, data-driven{" "}
                    <a href="#forecast" className="font-medium text-brand hover:underline">
                      price forecast
                    </a>{" "}
                    is explained below.
                  </>
                ),
              },
              { term: "Colours", text: <><span className="text-neg">Red</span> hurts, <span className="text-pos">green</span> helps. Animated lines trace the path back to the company.</> },
              { term: "Ripple", text: "Every intermediate company the shock passes through, with its own score." },
              { term: "What moves it", text: "The score of a full outage (left) and a full boost (right) at every supplier, ranked." },
              { term: "▲ / ▼", text: "What an upside or downside shock looks like for that capability in practice." },
            ]}
          />
        </GuideSection>

        <GuideSection id="model" title="How the score works" lead="A deliberately simple, transparent model. Every parameter below is read from the running code.">
          <ModelSection methodology={methodology} example={example} />
        </GuideSection>

        <GuideSection id="capabilities" title="Capabilities" lead="What a company needs from a supplier, independent of how the supplier is classified.">
          <CapabilityTable methodology={methodology} />
        </GuideSection>

        <GuideSection id="levels" title="Criticality & evidence">
          <LevelTables methodology={methodology} />
        </GuideSection>

        <GuideSection
          id="registration"
          title="Official registration"
          lead="Official codes describe what a company is registered as — not what it supplies to a given customer."
        >
          <Points
            items={[
              { term: "GICS", text: "Global Industry Classification Standard by MSCI and S&P, used by most indices and ETFs. Recorded only at the level known (sector, group, industry or sub-industry)." },
              { term: "SIC", text: "Standard Industrial Classification code the SEC assigns to every EDGAR filer. Only companies filing with the SEC have one." },
            ]}
          />
          {example && <RegistrationExamples view={example} />}
        </GuideSection>

        <GuideSection id="insights" title="Insights" lead="Computed from the chain on every company page.">
          <div className="grid gap-3 sm:grid-cols-2">
            {methodology.analyzers.map((analyzer) => (
              <div key={analyzer.analyzerId} className="rounded-xl border border-line bg-panel p-4">
                <p className="font-semibold text-ink">{analyzer.title}</p>
                <p className="mt-0.5 text-[13px] text-ink-3">{analyzer.question}</p>
                <p className="mt-2 text-[13px] leading-relaxed">{analyzer.methodology}</p>
              </div>
            ))}
          </div>
        </GuideSection>

        <GuideSection
          id="forecast"
          title="Price forecast"
          lead="Where a forecast service covers the company, its page shows a dated estimate of the next Nasdaq closing price, learned from the prices of the company's suppliers."
        >
          <p>
            Unlike the impact score, the forecast is a statistical model trained on years of supplier and company prices by a separate service,{" "}
            <span className="num text-[13px]">depentrade_ml</span>. Shocks you simulate on the map do not change it.
          </p>
          <ForecastIllustration />
          <Points
            items={[
              { term: "Expected close", text: "The model's estimate of the session's closing price in US dollars, and its change from the previous close." },
              {
                term: "80% interval",
                text: "A range built from the model's past errors: in the backtest it contained the actual close in about 80% of sessions. On the bar, the dot is the estimate and the tick the previous close.",
              },
              {
                term: "Supplier effects",
                text: "How much each supplier's current prices move the estimate, compared with that supplier at its training average. The path shows how the supplier reaches the company on the map.",
              },
              {
                term: "Backtest",
                text: "Average dollar miss on sessions the model never saw, next to simply carrying the previous close forward — the benchmark any price model has to beat.",
              },
              {
                term: "Model",
                text: "A short hash of the exact fitted model and the last session it was trained on, so an estimate can always be traced and replayed.",
              },
            ]}
          />
          <p>
            <strong className="text-ink">Timing.</strong> Inputs are frozen at <span className="num text-ink">09:00 UTC</span> on each Nasdaq session: Asian
            markets have closed for the day, while European and US suppliers contribute earlier closes. The estimate is recorded once and shown unchanged for the
            rest of the day. It may be issued after the US open, but it never uses data from after the cutoff.
          </p>
          <ForecastStates />
        </GuideSection>

        <GuideSection id="data" title="Data & limits">
          <ul className="flex list-disc flex-col gap-2 pl-5 marker:text-ink-4">
            <li>Links come from company filings (e.g. NVIDIA&apos;s Form 10-K), official announcements, and industry and press reporting. Each link names its source.</li>
            <li>SIC codes were checked against SEC EDGAR on {example?.coverage?.reviewedOn ?? "the review date"}. GICS codes are as publicly reported.</li>
            <li>
              <em>Reported</em> links are not confirmed by an official filing; <em>inferred</em> links are placeholders based on industry structure.
            </li>
            <li>&ldquo;Constrained&rdquo; capabilities are an analyst judgment as of the review date and change over time.</li>
            <li>Shares between suppliers come from criticality weights, not measured market shares. Inventories, contracts, pricing power and timing are not modelled.</li>
            <li>
              The price forecast measures statistical association. Shared industry and market moves can explain a supplier effect, so it does not show cause. The
              backtest applies today&apos;s supplier list to past prices.
            </li>
            <li>Research data. Not investment advice.</li>
          </ul>
          {example?.coverage && (
            <p className="rounded-xl bg-panel p-4 text-[13px] text-ink-3">
              <span className="font-medium text-ink-2">{example.companies[example.rootId].name} scope · </span>
              {example.coverage.scope}
            </p>
          )}
        </GuideSection>
      </article>
    </div>
  );
}

function ModelSection({ methodology, example }: { methodology: MethodologyView; example: DependencyChainView | null }) {
  const { hopDamping, unconstrainedUpside } = methodology.impactModel;
  const showcase = example ? pickShowcase(example) : null;

  return (
    <>
      <p>
        <strong className="text-ink">1 · Each link passes on part of a shock.</strong> The more critical the link and the fewer alternatives the customer has
        for that capability, the more passes through.
      </p>
      <Formula note="Share splits a capability between its suppliers in proportion to their weights; a sole supplier has share 1.">
        coefficient = weight(criticality) × weight / Σ weights of all suppliers of that capability
      </Formula>
      <div className="flex flex-wrap gap-2">
        {methodology.criticality.map((level) => (
          <span key={level.id} className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-1.5 text-[13px]">
            <CriticalityBars rank={level.rank} label={level.label} />
            {level.label}
            <span className="num text-ink-3">{level.weight}</span>
          </span>
        ))}
      </div>

      <p>
        <strong className="text-ink">2 · Distance softens shocks.</strong> Every hop after the first is multiplied by{" "}
        <span className="num text-ink">{hopDamping}</span> — inventories, installed equipment and lead times buffer distant problems.
      </p>

      <p>
        <strong className="text-ink">3 · Paths add up, but never past 100.</strong> When a shock reaches a company along several paths, they combine like
        independent channels.
      </p>
      <Formula>impact = 1 − Π (1 − path)</Formula>

      <p>
        <strong className="text-ink">4 · Upside needs a bottleneck.</strong> Improvements pass through in full only where the capability is currently
        capacity-constrained (marked <span className="text-warn">●</span> below). Elsewhere they are multiplied by{" "}
        <span className="num text-ink">{unconstrainedUpside}</span>: the next bottleneck caps the gain.
      </p>

      {showcase && example && (
        <div className="rounded-2xl border border-line bg-panel p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-4">Worked example</p>
          <p className="mt-2">
            A full outage at <strong className="text-ink">{example.companies[showcase.id].name}</strong> reaches{" "}
            {example.companies[example.rootId].name} through {showcase.path.length} compan{showcase.path.length === 1 ? "y" : "ies"}:
          </p>
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {showcase.path.map(([id, value]) => (
              <li key={id} className="rounded-md bg-panel-2 px-2 py-1 text-[13px]">
                {example.companies[id].name} <span className="num font-semibold text-neg">{formatSigned(-value * 100)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-6">
            <div>
              <p className="num text-3xl font-semibold text-neg">{formatSigned(-showcase.down * 100)}</p>
              <p className="text-[12px] text-ink-3">outage −100</p>
            </div>
            <div>
              <p className="num text-3xl font-semibold text-pos">{formatSigned(showcase.up * 100)}</p>
              <p className="text-[12px] text-ink-3">boost +100</p>
            </div>
          </div>
          <Link href={`/companies/${example.rootId}`} className="mt-4 inline-block text-[13px] font-medium text-brand hover:underline">
            Try it on the map →
          </Link>
        </div>
      )}
    </>
  );
}

/** The top mover that travels through the most intermediate companies — the most instructive example. */
function pickShowcase(view: DependencyChainView) {
  const candidates = view.movers.slice(0, 5).map((mover) => {
    const path = Object.entries(view.impact[mover.companyId]?.down ?? {})
      .filter(([id]) => id !== view.rootId)
      .sort(([, a], [, b]) => b - a);
    return { id: mover.companyId, down: mover.down, up: mover.up, path };
  });
  return candidates.sort((a, b) => b.path.length - a.path.length)[0] ?? null;
}

function CapabilityTable({ methodology }: { methodology: MethodologyView }) {
  return (
    <div className="flex flex-col gap-6">
      {methodology.domains.map((domain) => {
        const capabilities = methodology.capabilities.filter((c) => c.domainId === domain.id);
        if (capabilities.length === 0) return null;
        return (
          <div key={domain.id}>
            <p className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-4">
              <DomainDot domainId={domain.id} className="size-1.5" />
              {domain.label}
            </p>
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
              {capabilities.map((capability) => (
                <li key={capability.id} className="grid gap-1 px-4 py-3 text-[13px] sm:grid-cols-[1fr_1fr]">
                  <div>
                    <p className="font-medium text-ink">
                      {capability.name}
                      {capability.constrained && (
                        <span className="ml-1.5 text-warn" title="Currently capacity-constrained">
                          ●
                        </span>
                      )}
                    </p>
                    <p className="text-ink-3">{capability.description}</p>
                  </div>
                  <div className="flex flex-col gap-0.5 sm:pl-4">
                    <span className="text-pos">▲ {capability.upside}</span>
                    <span className="text-neg">▼ {capability.downside}</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function LevelTables({ methodology }: { methodology: MethodologyView }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-xl border border-line bg-panel p-4">
        <p className="font-semibold text-ink">Criticality</p>
        <p className="text-[13px] text-ink-3">How badly the customer is hurt if the link breaks.</p>
        <ul className="mt-3 flex flex-col gap-2.5 text-[13px]">
          {methodology.criticality.map((level) => (
            <li key={level.id} className="grid grid-cols-[4.5rem_1fr] items-start gap-2">
              <span className="flex items-center gap-2 font-medium text-ink">
                <CriticalityBars rank={level.rank} label={level.label} />
                {level.label}
              </span>
              <span>{level.description}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-xl border border-line bg-panel p-4">
        <p className="font-semibold text-ink">Evidence</p>
        <p className="text-[13px] text-ink-3">How strongly the link is backed by public information.</p>
        <ul className="mt-3 flex flex-col gap-2.5 text-[13px]">
          {methodology.evidence.map((level) => (
            <li key={level.id} className="grid grid-cols-[5.5rem_1fr] items-start gap-2">
              <span className="flex items-center gap-2 font-medium text-ink">
                <EvidenceDot id={level.id} label={level.label} />
                {level.label}
              </span>
              <span>{level.description}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Companies in the example chain whose official label hides their role. */
function RegistrationExamples({ view }: { view: DependencyChainView }) {
  const rootSector = view.companies[view.rootId].classifications.find((c) => c.scheme === "GICS")?.sector;
  const examples = view.nodes
    .filter((node) => node.tier > 0)
    .map((node) => {
      const company = view.companies[node.companyId];
      const official = company.classifications.find((c) => c.scheme === "GICS");
      const role = view.edges.find((e) => e.supplierId === node.companyId);
      return { company, official, role: role ? view.capabilities[role.capabilityId].name : "" };
    })
    .filter(({ official }) => official && official.sector !== rootSector)
    .slice(0, 8);

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="grid grid-cols-[1fr_1fr_1fr] gap-3 border-b border-line px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-4">
        <span>Company</span>
        <span>Supplies</span>
        <span>Registered as</span>
      </div>
      <ul className="divide-y divide-line text-[13px]">
        {examples.map(({ company, official, role }) => (
          <li key={company.id} className="grid grid-cols-[1fr_1fr_1fr] gap-3 px-4 py-2.5">
            <span className="font-medium text-ink">{company.name}</span>
            <span>{role}</span>
            <span className="text-ink-3">{official!.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Illustrative values on generic names: shows the real panel component, never a real forecast. */
const EXAMPLE_FORECAST: PriceForecastView = {
  status: "issued",
  companyName: "Example Co.",
  session: "2026-12-01",
  expectedCloseUsd: 120.4,
  interval80Usd: [116.2, 124.9],
  previousSession: "2026-11-30",
  previousCloseUsd: 119.8,
  changePercent: (120.4 / 119.8 - 1) * 100,
  cutoffUtc: "2026-12-01T09:00:00Z",
  issuedAt: "2026-12-01T09:05:00Z",
  issuedDuringSession: false,
  supplierEffects: [
    { companyId: "a", name: "Foundry A", domainId: "fabrication", priceEffectUsd: 0.84, route: [{ capability: "Leading-edge foundry", dependent: "Example Co." }] },
    {
      companyId: "b",
      name: "Wafer maker B",
      domainId: "materials",
      priceEffectUsd: 0.52,
      route: [
        { capability: "Silicon wafers", dependent: "Foundry A" },
        { capability: "Leading-edge foundry", dependent: "Example Co." },
      ],
    },
    { companyId: "c", name: "Memory maker C", domainId: "memory", priceEffectUsd: -0.37, route: [{ capability: "High-bandwidth memory", dependent: "Example Co." }] },
    { companyId: "d", name: "Substrate maker D", domainId: "packaging", priceEffectUsd: 0.21, route: [{ capability: "Package substrates", dependent: "Example Co." }] },
  ],
  suppliersAvailable: 40,
  model: { label: "Supplier returns applied to the previous close", version: "a1b2c3d4e5f6", trainedThrough: "2026-11-30" },
  holdout: { sessions: 504, modelMaeUsd: 2.8, previousCloseMaeUsd: 2.9, intervalCoverage: 0.84 },
};

function ForecastIllustration() {
  return (
    <figure className="flex flex-col gap-2">
      <PriceForecastPanel view={EXAMPLE_FORECAST} />
      <figcaption className="text-[12px] text-ink-4">Example layout with illustrative values for a fictional company — not a forecast.</figcaption>
    </figure>
  );
}

/** What the panel says when there is no estimate, and why. */
function ForecastStates() {
  const states = [
    { when: "Weekend or exchange holiday", says: "Nasdaq is closed today." },
    { when: "Before 09:00 UTC, or today's prices are not imported yet", says: "Waiting for today's supplier prices." },
    { when: "Fewer than 80% of listed suppliers have recent prices", says: "Too few suppliers have recent prices." },
    { when: "Price history changed since training", says: "The model needs retraining." },
    { when: "US close passed with no estimate issued", says: "The session closed before a forecast was issued." },
    { when: "Service down or not responding", says: "Forecast temporarily unavailable, with a Retry button." },
  ];
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="grid grid-cols-[1fr_1fr] gap-3 border-b border-line px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-4">
        <span>When</span>
        <span>The panel says</span>
      </div>
      <ul className="divide-y divide-line text-[13px]">
        {states.map((state) => (
          <li key={state.when} className="grid grid-cols-[1fr_1fr] gap-3 px-4 py-2.5">
            <span className="text-ink-2">{state.when}</span>
            <span className="text-ink">{state.says}</span>
          </li>
        ))}
      </ul>
      <p className="border-t border-line px-4 py-2.5 text-[12px] text-ink-3">
        The chain map, shock simulator and insights work the same whether or not a forecast is available.
      </p>
    </div>
  );
}
