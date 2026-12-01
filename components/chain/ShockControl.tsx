"use client";

import { formatSigned, impactColor } from "@/components/ui/indicators";
import { SHOCK_PRESETS } from "./impact";

/** Slider + presets for the size and direction of a supplier shock. */
export function ShockControl({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <label htmlFor="shock" className="text-[11px] font-medium uppercase tracking-[0.12em] text-ink-4">
          Shock
        </label>
        <span className="num text-lg font-semibold" style={{ color: impactColor(value) }}>
          {formatSigned(value)}
        </span>
      </div>
      <input
        id="shock"
        type="range"
        min={-100}
        max={100}
        step={5}
        value={value}
        onChange={(event) => onChange(Number(event.target.value) || (value < 0 ? -5 : 5))}
        className="shock-range mt-2"
        aria-valuetext={`${formatSigned(value)} points`}
      />
      <div className="mt-3 grid grid-cols-6 gap-1">
        {SHOCK_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => onChange(preset)}
            className={`num rounded-md border py-1 text-[11px] font-medium transition ${
              value === preset ? "border-ink bg-ink text-bg" : "border-line text-ink-3 hover:border-ink-3 hover:text-ink"
            }`}
          >
            {formatSigned(preset)}
          </button>
        ))}
      </div>
    </div>
  );
}
