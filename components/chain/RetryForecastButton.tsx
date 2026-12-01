"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/** Re-renders the route's Server Components, which reads the forecast again. */
export function RetryForecastButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
      className="rounded-md border border-line px-2.5 py-1 text-[12px] font-medium text-ink-2 transition hover:bg-panel-2 disabled:opacity-60"
    >
      {pending ? "Retrying…" : "Retry"}
    </button>
  );
}
