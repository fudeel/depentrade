/** Compact, text-free indicators. Each carries a tooltip with the full meaning. */

export function domainColor(domainId: string | null): string {
  return domainId ? `var(--d-${domainId})` : "var(--ink)";
}

/** Four signal bars; filled = criticality rank (1–4). */
export function CriticalityBars({ rank, label }: { rank: number; label: string }) {
  return (
    <span title={`Criticality: ${label}`} className="inline-flex h-3 items-end gap-[2px]" role="img" aria-label={`Criticality ${label}`}>
      {[1, 2, 3, 4].map((level) => (
        <span
          key={level}
          className="w-[3px] rounded-[1px]"
          style={{
            height: `${4 + level * 2}px`,
            background: level <= rank ? (rank >= 4 ? "var(--neg)" : rank === 3 ? "var(--warn)" : "var(--ink-3)") : "var(--line-strong)",
          }}
        />
      ))}
    </span>
  );
}

/** Solid = disclosed, ring = reported, dashed = inferred. */
export function EvidenceDot({ id, label }: { id: string; label: string }) {
  const style =
    id === "disclosed"
      ? { background: "var(--ink-2)" }
      : id === "reported"
        ? { boxShadow: "inset 0 0 0 1.5px var(--ink-2)" }
        : { border: "1.5px dashed var(--ink-3)" };
  return <span title={`Evidence: ${label}`} role="img" aria-label={`Evidence ${label}`} className="inline-block size-2.5 rounded-full" style={style} />;
}

export function DomainDot({ domainId, className = "size-2" }: { domainId: string | null; className?: string }) {
  return <span aria-hidden="true" className={`inline-block shrink-0 rounded-full ${className}`} style={{ background: domainColor(domainId) }} />;
}

/** "−45", "+12", "0" with a true minus sign. */
export function formatSigned(value: number): string {
  const rounded = Math.round(value);
  if (rounded === 0) return "0";
  return rounded > 0 ? `+${rounded}` : `−${Math.abs(rounded)}`;
}

export function impactColor(value: number): string {
  if (Math.round(value) === 0) return "var(--ink-3)";
  return value < 0 ? "var(--neg)" : "var(--pos)";
}
