import { connection } from "next/server";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const reasons: Record<string, string> = {
  no_issued_forecast: "No forecast was issued for this session.",
  waiting_for_session_data: "Waiting for eligible supplier prices.",
  session_closed: "The issuance window has closed.",
  insufficient_supplier_coverage: "Too few suppliers have recent prices.",
  refit_required: "The model needs training on the current price basis.",
};

async function getEstimate(company: string, session: string) {
  try {
    const url = new URL(
      "/v1/companies/" + encodeURIComponent(company) + "/forecast",
      process.env.DEPENTRADE_ML_URL || "http://127.0.0.1:8787",
    );
    url.search = new URLSearchParams({
      target: "next_session_close_usd",
      as_of: session,
    }).toString();
    const token = process.env.DEPENTRADE_ML_TOKEN;
    const response = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: token ? { Authorization: "Bearer " + token } : {},
    });
    if (!response.ok) throw new Error("Forecast request failed");
    const envelope = await response.json();
    if (envelope.company_id !== company || envelope.as_of !== session)
      throw new Error("Unexpected session");
    const result = envelope.result;
    if (result?.status === "unavailable") {
      return {
        message:
          reasons[result.reason] ??
          "No forecast is available for this session.",
      };
    }
    const range = result?.empirical_interval_80_usd;
    if (
      result?.status !== "available" ||
      !Number.isFinite(result.expected_close_usd) ||
      !Array.isArray(range) ||
      range.length !== 2 ||
      !range.every(Number.isFinite)
    ) {
      throw new Error("Invalid forecast");
    }
    return {
      price: usd.format(result.expected_close_usd),
      range: range.map((value) => usd.format(value)).join(" – "),
    };
  } catch {
    return { message: "The forecast service is unavailable." };
  }
}

export async function PriceForecast({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  if (companyId !== "nvidia") return null;
  await connection();
  const date = new Date().toISOString().slice(0, 10);
  const forecast = await getEstimate(companyId, date);
  return (
    <section
      aria-label="NVIDIA price forecast"
      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-panel px-5 py-4"
    >
      <div>
        <h2 className="font-semibold text-ink">
          NVIDIA closing-price forecast
        </h2>
        <p className="text-sm text-ink-3">
          Session {date} · Supplier data cutoff 09:00 UTC
        </p>
      </div>
      {forecast.price ? (
        <div className="flex flex-wrap items-baseline gap-x-4">
          <strong className="font-mono text-2xl text-ink">
            {forecast.price}
          </strong>
          <span className="text-sm text-ink-2">
            Empirical 80% interval {forecast.range}
          </span>
        </div>
      ) : (
        <p className="text-sm text-ink-2">{forecast.message}</p>
      )}
    </section>
  );
}
