import type { PriceForecastView, SupplierEffectView } from "@/core/presentation/view-models";
import { DomainDot } from "@/components/ui/indicators";
import { RetryForecastButton } from "./RetryForecastButton";

type IssuedView = Extract<PriceForecastView, { status: "issued" }>;

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** "+$0.63", "−$0.35" with a true minus sign. */
function signedUsd(value: number): string {
  const text = usd.format(Math.abs(value));
  if (text === usd.format(0)) return text;
  return value > 0 ? `+${text}` : `−${text}`;
}

function signedPercent(value: number): string {
  const text = `${Math.abs(value).toFixed(2)}%`;
  if (text === "0.00%") return text;
  return value > 0 ? `+${text}` : `−${text}`;
}

const signColor = (value: number) => (value > 0 ? "var(--pos)" : value < 0 ? "var(--neg)" : "var(--ink-3)");

/** "15:58 UTC" */
const utcTime = (iso: string) => `${new Date(iso).toISOString().slice(11, 16)} UTC`;

/**
 * Dated closing-price estimate from the depentrade_ml service, or why there is none.
 * Layout follows the panel's own width (container queries), so it also fits narrow columns such as the Guide.
 */
export function PriceForecastPanel({ view }: { view: PriceForecastView }) {
  return (
    <section aria-labelledby="forecast-title" className="@container overflow-hidden rounded-2xl border border-line bg-panel">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line px-5 py-3.5">
        <h2 id="forecast-title" className="font-semibold tracking-tight">
          {view.companyName} closing-price forecast
        </h2>
        <p className="num text-[11px] text-ink-3">Session {view.session} · supplier data cutoff 09:00 UTC</p>
      </header>
      {view.status === "issued" ? (
        <Issued view={view} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <p className="text-sm text-ink-2" role={view.status === "failed" ? "alert" : undefined}>
            {view.message}
          </p>
          {view.status === "failed" && view.retryable && <RetryForecastButton />}
        </div>
      )}
    </section>
  );
}

function Issued({ view }: { view: IssuedView }) {
  const [low, high] = view.interval80Usd;
  return (
    <>
      <div className="grid gap-px bg-line @4xl:grid-cols-[minmax(0,24rem)_1fr]">
        <div className="flex flex-col gap-3 bg-panel px-5 py-4">
          <div>
            <div className="flex items-baseline gap-3">
              <strong className="num text-3xl font-semibold tracking-tight">{usd.format(view.expectedCloseUsd)}</strong>
              <span className="num text-sm font-medium" style={{ color: signColor(view.changePercent) }}>
                {signedPercent(view.changePercent)}
              </span>
            </div>
            <p className="mt-1 text-[12px] text-ink-3">
              Expected close · vs <span className="num">{usd.format(view.previousCloseUsd)}</span> on{" "}
              <span className="num">{view.previousSession}</span>
            </p>
          </div>
          <IntervalBar low={low} high={high} expected={view.expectedCloseUsd} previous={view.previousCloseUsd} />
          <p className="text-[12px] text-ink-2">
            80% interval{" "}
            <span className="num">
              {usd.format(low)} – {usd.format(high)}
            </span>
          </p>
        </div>

        <div className="min-w-0 bg-panel px-5 py-4">
          <h3 className="text-[11px] uppercase tracking-[0.12em] text-ink-4">Largest supplier effects</h3>
          <p className="mt-0.5 text-[11px] text-ink-4">Change in the estimate vs. each supplier at its training average</p>
          {view.supplierEffects.length > 0 ? (
            <ul className="mt-2 flex flex-col">
              {view.supplierEffects.map((effect) => (
                <EffectRow key={effect.companyId} effect={effect} />
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-[12px] text-ink-3">No supplier effects were reported.</p>
          )}
        </div>
      </div>

      <footer className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-5 py-2.5 text-[11px] text-ink-3">
        <span>
          Backtest over <span className="num">{view.holdout.sessions}</span> sessions: average miss{" "}
          <span className="num">{usd.format(view.holdout.modelMaeUsd)}</span> vs{" "}
          <span className="num">{usd.format(view.holdout.previousCloseMaeUsd)}</span> carrying the previous close
        </span>
        <span>
          80% interval held <span className="num">{Math.round(view.holdout.intervalCoverage * 100)}%</span>
        </span>
        <span>
          <span className="num">{view.suppliersAvailable}</span> suppliers priced
        </span>
        <span title={view.model.label}>
          Model <span className="num">{view.model.version}</span> · trained through <span className="num">{view.model.trainedThrough}</span>
        </span>
        <span>
          Issued <span className="num">{utcTime(view.issuedAt)}</span>
          {view.issuedDuringSession && " during the session, from pre-open inputs"}
        </span>
      </footer>
    </>
  );
}

function EffectRow({ effect }: { effect: SupplierEffectView }) {
  const route = effect.route.map((step) => `${step.capability} → ${step.dependent}`).join(" · ");
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-baseline gap-x-3 border-b border-line py-1.5 last:border-b-0 @xl:grid-cols-[minmax(0,10rem)_4.5rem_minmax(0,1fr)]">
      <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium">
        <DomainDot domainId={effect.domainId} className="size-1.5" />
        <span className="truncate">{effect.name}</span>
      </span>
      <span className="num text-right text-[12px]" style={{ color: signColor(effect.priceEffectUsd) }}>
        {signedUsd(effect.priceEffectUsd)}
      </span>
      <span title={route} className="col-span-2 truncate text-[11px] text-ink-3 @xl:col-span-1">
        {route}
      </span>
    </li>
  );
}

/** Interval band with the expected close (solid) and previous close (tick). */
function IntervalBar({ low, high, expected, previous }: { low: number; high: number; expected: number; previous: number }) {
  const min = Math.min(low, previous);
  const max = Math.max(high, previous);
  const pad = (max - min) * 0.08 || 1;
  const at = (value: number) => `${((value - (min - pad)) / (max - min + 2 * pad)) * 100}%`;
  return (
    <div className="relative h-6" aria-hidden="true">
      <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line-strong" />
      <span className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-full bg-brand-soft" style={{ left: at(low), right: `calc(100% - ${at(high)})` }} />
      <span className="absolute top-1/2 h-4 w-px -translate-y-1/2 bg-ink-3" style={{ left: at(previous) }} title="Previous close" />
      <span className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand ring-2 ring-panel" style={{ left: at(expected) }} />
    </div>
  );
}
