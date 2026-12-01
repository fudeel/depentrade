import type {
  PriceForecastFailure,
  PriceForecastOutcome,
  PriceForecastQuery,
  PriceForecastService,
} from "@/core/application/ports/PriceForecastService";
import { PRICE_FORECAST_TARGET } from "@/core/domain/forecast/PriceForecast";
import { parseForecastResponse } from "./ForecastResponseParser";

export interface HttpPriceForecastServiceOptions {
  /** Origin of the Rust service, e.g. `http://127.0.0.1:8787`. */
  readonly baseUrl: string;
  /** Bearer credential; required when the service runs with DEPENTRADE_ML_TOKEN. */
  readonly token?: string;
  /** Budget for each attempt, headers and body included. */
  readonly timeoutMs?: number;
  /** Pause before the single retry of a transient failure. */
  readonly retryDelayMs?: number;
  readonly fetch?: typeof fetch;
  readonly log?: (message: string) => void;
}

interface Attempt {
  readonly outcome: PriceForecastOutcome;
  /** True when a second attempt could plausibly succeed right away. */
  readonly transient: boolean;
}

const failed = (failure: PriceForecastFailure, transient = false): Attempt => ({
  outcome: { status: "failed", failure },
  transient,
});

/**
 * Adapter for `GET /v1/companies/{id}/forecast` on the depentrade_ml service.
 * Branches on the HTTP status, validates the body, and retries a refused connection
 * or a 503 once. A timeout is not retried, so a hung service costs one timeout at most.
 */
export class HttpPriceForecastService implements PriceForecastService {
  private readonly baseUrl: string;
  private readonly token: string | undefined;
  private readonly timeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly fetch: typeof fetch;
  private readonly log: (message: string) => void;

  constructor(options: HttpPriceForecastServiceOptions) {
    this.baseUrl = options.baseUrl;
    this.token = options.token || undefined;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.retryDelayMs = options.retryDelayMs ?? 250;
    this.fetch = options.fetch ?? globalThis.fetch;
    this.log = options.log ?? ((message) => console.error(message));
  }

  async forecast(query: PriceForecastQuery): Promise<PriceForecastOutcome> {
    const first = await this.attempt(query);
    if (!first.transient) return first.outcome;
    await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
    return (await this.attempt(query)).outcome;
  }

  private url({ companyId, session }: PriceForecastQuery): URL {
    const url = new URL(`/v1/companies/${encodeURIComponent(companyId)}/forecast`, this.baseUrl);
    url.search = new URLSearchParams({ target: PRICE_FORECAST_TARGET, as_of: session }).toString();
    return url;
  }

  private async attempt(query: PriceForecastQuery): Promise<Attempt> {
    let url: URL;
    try {
      url = this.url(query);
    } catch {
      // A bad setting must only disable the forecast panel, never the pages around it.
      this.log(`DEPENTRADE_ML_URL is not a valid URL: "${this.baseUrl}"`);
      return failed("unreachable");
    }
    const where = `forecast service ${url.origin}`;
    let response: Response;
    try {
      response = await this.fetch(url, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: { Accept: "application/json", ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      this.log(`${where} ${timedOut ? `timed out after ${this.timeoutMs} ms` : `unreachable: ${describe(error)}`}`);
      return failed("unreachable", !timedOut);
    }

    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      switch (response.status) {
        case 404:
          return { outcome: { status: "not_covered" }, transient: false };
        case 401:
          this.log(`${where} rejected the credential; check DEPENTRADE_ML_TOKEN`);
          return failed("unauthorized");
        case 400:
          this.log(`${where} rejected ${url.pathname}${url.search}`);
          return failed("rejected");
        default:
          this.log(`${where} answered HTTP ${response.status}`);
          return failed("unreachable", response.status === 503);
      }
    }

    try {
      return { outcome: parseForecastResponse(await response.json(), query), transient: false };
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      if (timedOut) {
        this.log(`${where} timed out while sending the forecast`);
        return failed("unreachable");
      }
      this.log(`${where} sent an invalid forecast: ${describe(error)}`);
      return failed("invalid_response");
    }
  }
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause instanceof Error ? ` (${error.cause.message})` : "";
  return `${error.message}${cause}`;
}
