import type { AnalysisFinding, AnalysisReport } from "@/core/application/analysis/AnalysisReport";

/** Neutral ramp for composition segments; flagged segments use the warning colour. */
const RAMP = ["var(--ink-2)", "var(--ink-3)", "var(--ink-4)", "var(--line-strong)", "var(--line)"];

const SEVERITY_COLOR: Readonly<Record<string, string>> = {
  risk: "var(--neg)",
  watch: "var(--warn)",
  info: "var(--ink-4)",
};

/** A report whose findings all carry a metric reads as parts of a whole. */
export function isComposition(report: AnalysisReport): boolean {
  return report.findings.length > 0 && report.findings.every((finding) => finding.metric);
}

/**
 * Renders any analysis report: compositions as a stacked bar, the rest as a ranked list.
 */
export function InsightCard({ report, onSelect }: { report: AnalysisReport; onSelect?: (companyId: string) => void }) {
  return (
    <section className="min-w-0 rounded-2xl border border-line bg-panel p-5" title={report.question}>
      <h3 className="text-[13px] font-semibold tracking-tight">{report.title}</h3>
      {report.findings.length === 0 ? (
        <p className="mt-3 text-[13px] text-ink-4">—</p>
      ) : isComposition(report) ? (
        <Composition findings={report.findings} />
      ) : (
        <RankedList findings={report.findings} onSelect={onSelect} />
      )}
    </section>
  );
}

function segmentColor(finding: AnalysisFinding, index: number): string {
  return finding.severity === "info" ? RAMP[Math.min(index, RAMP.length - 1)] : SEVERITY_COLOR[finding.severity];
}

function Composition({ findings }: { findings: readonly AnalysisFinding[] }) {
  let infoIndex = 0;
  const colored = findings.map((finding) => ({ finding, color: segmentColor(finding, finding.severity === "info" ? infoIndex++ : 0) }));
  const total = findings[0].metric!.total;

  return (
    <>
      <div className="mt-3 flex h-2 gap-[2px] overflow-hidden rounded-full" aria-hidden="true">
        {colored.map(({ finding, color }) => (
          <span key={finding.key} style={{ flexGrow: finding.metric!.value, background: color }} />
        ))}
      </div>
      <ul className="mt-3 flex flex-col gap-1.5">
        {colored.map(({ finding, color }) => (
          <li key={finding.key} className="text-[12px]" title={finding.companies.map((c) => c.name).join(", ")}>
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-sm" style={{ background: color }} />
                <span className="truncate text-ink-2">{finding.label}</span>
              </span>
              <span className="num shrink-0 text-ink-3">
                {finding.metric!.value}
                <span className="text-ink-4">/{total}</span>
              </span>
            </div>
            {finding.detail && <p className="truncate pl-4 text-[11px] text-ink-4">{finding.detail}</p>}
          </li>
        ))}
      </ul>
    </>
  );
}

function RankedList({ findings, onSelect }: { findings: readonly AnalysisFinding[]; onSelect?: (companyId: string) => void }) {
  return (
    <ul className="mt-2 flex flex-col">
      {findings.map((finding) => (
        <li key={finding.key}>
          <button
            type="button"
            disabled={!onSelect || !finding.subject}
            onClick={() => finding.subject && onSelect?.(finding.subject.id)}
            className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition enabled:hover:bg-panel-2"
          >
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: SEVERITY_COLOR[finding.severity] }} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">{finding.label}</span>
              <span className="block truncate text-[11px] text-ink-4">{finding.detail}</span>
            </span>
            <span
              className="num shrink-0 rounded-md bg-panel-2 px-1.5 py-0.5 text-[11px] text-ink-3"
              title={`Relied on by ${finding.companies.map((c) => c.name).join(", ")}`}
            >
              ×{finding.companies.length}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
