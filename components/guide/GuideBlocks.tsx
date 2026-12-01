import type { ReactNode } from "react";

export interface TocItem {
  readonly id: string;
  readonly label: string;
}

export function GuideToc({ items }: { items: readonly TocItem[] }) {
  return (
    <nav aria-label="Guide sections" className="lg:sticky lg:top-24">
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-4">Guide</p>
      <ol className="flex gap-1 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
        {items.map((item, index) => (
          <li key={item.id} className="shrink-0">
            <a href={`#${item.id}`} className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-ink-3 transition hover:bg-panel hover:text-ink">
              <span className="num text-[10px] text-ink-4">{String(index + 1).padStart(2, "0")}</span>
              {item.label}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function GuideSection({ id, title, lead, children }: { id: string; title: string; lead?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-line pt-10 first:border-t-0 first:pt-0">
      <h2 className="text-2xl font-semibold tracking-[-0.02em]">{title}</h2>
      {lead && <p className="mt-2 text-[17px] leading-relaxed text-ink-2">{lead}</p>}
      <div className="mt-5 flex flex-col gap-4 text-[15px] leading-relaxed text-ink-2">{children}</div>
    </section>
  );
}

export function Formula({ children, note }: { children: ReactNode; note?: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-4 py-3">
      <p className="num overflow-x-auto whitespace-nowrap text-[13px] text-ink">{children}</p>
      {note && <p className="mt-1.5 text-[12px] text-ink-3">{note}</p>}
    </div>
  );
}

export function Points({ items }: { items: readonly { term: ReactNode; text: ReactNode }[] }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-[10rem_1fr]">
      {items.map((item, index) => (
        <div key={index} className="contents">
          <dt className="font-medium text-ink">{item.term}</dt>
          <dd className="text-ink-2">{item.text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Static illustration of how the map is read. */
export function MapIllustration() {
  return (
    <figure className="canvas-grid overflow-x-auto rounded-2xl border border-line bg-panel p-4">
      <svg viewBox="0 0 560 190" className="h-auto w-full min-w-[480px]" role="img" aria-label="A company on the left, tier 1 suppliers in the middle, tier 2 on the right">
        <g fontFamily="var(--font-jetbrains)" fontSize="9" fill="var(--ink-4)" letterSpacing="1">
          <text x="16" y="16">COMPANY</text>
          <text x="196" y="16">TIER 1</text>
          <text x="376" y="16">TIER 2</text>
        </g>
        <path d="M136,58 C166,58 166,48 196,48" stroke="var(--ink-3)" strokeWidth="2.4" fill="none" />
        <path d="M136,58 C166,58 166,108 196,108" stroke="var(--line-strong)" strokeWidth="1.2" fill="none" />
        <path d="M316,48 C346,48 346,78 376,78" stroke="var(--neg)" strokeWidth="2.4" fill="none" className="edge-flow" />
        <path d="M316,108 C346,108 346,78 376,78" stroke="var(--line-strong)" strokeWidth="1.2" fill="none" />
        <rect x="16" y="30" width="120" height="56" rx="10" fill="var(--ink)" />
        <text x="28" y="50" fill="var(--bg)" fontSize="12" fontWeight="600">Company</text>
        <text x="28" y="76" fill="var(--neg)" fontSize="18" fontWeight="600" fontFamily="var(--font-jetbrains)">−48</text>
        <g>
          <rect x="196" y="35" width="120" height="26" rx="7" fill="color-mix(in oklab, var(--neg) 40%, var(--panel))" stroke="var(--line)" />
          <rect x="203" y="42" width="3" height="12" rx="1.5" fill="var(--d-fabrication)" />
          <text x="212" y="52" fontSize="11" fill="var(--ink)">Foundry</text>
          <text x="290" y="52" fontSize="10" fill="var(--neg)" fontFamily="var(--font-jetbrains)">−64</text>
          <rect x="196" y="95" width="120" height="26" rx="7" fill="var(--panel)" stroke="var(--line)" opacity="0.5" />
          <rect x="203" y="102" width="3" height="12" rx="1.5" fill="var(--d-design)" />
          <text x="212" y="112" fontSize="11" fill="var(--ink-3)">Software</text>
          <rect x="376" y="65" width="120" height="26" rx="7" fill="var(--panel)" stroke="var(--ink)" strokeWidth="1.5" />
          <rect x="383" y="72" width="3" height="12" rx="1.5" fill="var(--d-equipment)" />
          <text x="392" y="82" fontSize="11" fill="var(--ink)">Tool maker</text>
          <text x="470" y="82" fontSize="10" fill="var(--neg)" fontFamily="var(--font-jetbrains)">−100</text>
        </g>
        <g fontSize="10" fill="var(--ink-3)">
          <text x="376" y="120">selected · shock −100</text>
          <text x="196" y="150">colour stripe = role · thicker line = more critical</text>
          <text x="196" y="166">red flow = the shock travelling back to the company</text>
        </g>
      </svg>
    </figure>
  );
}
