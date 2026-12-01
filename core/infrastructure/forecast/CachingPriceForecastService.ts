import type { PriceForecastOutcome, PriceForecastQuery, PriceForecastService } from "@/core/application/ports/PriceForecastService";

/**
 * Decorator that keeps issued forecasts in memory, keyed by company and session.
 * The service archives an issued estimate and replays it unchanged, so a cached copy
 * stays correct and survives a later service outage. Withheld and failed reads are
 * never cached: "waiting for session data" becomes an estimate later the same day.
 */
export class CachingPriceForecastService implements PriceForecastService {
  private readonly issued = new Map<string, PriceForecastOutcome>();

  constructor(
    private readonly inner: PriceForecastService,
    private readonly capacity = 64,
  ) {}

  async forecast(query: PriceForecastQuery): Promise<PriceForecastOutcome> {
    const key = `${query.companyId}/${query.session}`;
    const cached = this.issued.get(key);
    if (cached) return cached;

    const outcome = await this.inner.forecast(query);
    if (outcome.status === "issued") {
      this.issued.set(key, outcome);
      if (this.issued.size > this.capacity) this.issued.delete(this.issued.keys().next().value!);
    }
    return outcome;
  }
}
