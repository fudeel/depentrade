import type { PriceForecastOutcome, PriceForecastService } from "../ports/PriceForecastService";

export interface GetPriceForecastInput {
  readonly companyId: string;
  /** Request time; its UTC date selects the session, so a new UTC day reads a new forecast. */
  readonly now: Date;
}

export interface PriceForecastReading {
  readonly companyId: string;
  /** ISO date of the session that was requested. */
  readonly session: string;
  readonly outcome: PriceForecastOutcome;
}

const COMPANY_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Reads the forecast for the company's session on the current UTC date. */
export class GetPriceForecast {
  constructor(private readonly service: PriceForecastService) {}

  async execute({ companyId, now }: GetPriceForecastInput): Promise<PriceForecastReading> {
    const session = now.toISOString().slice(0, 10);
    const outcome: PriceForecastOutcome = COMPANY_ID.test(companyId)
      ? await this.service.forecast({ companyId, session })
      : { status: "not_covered" };
    return { companyId, session, outcome };
  }
}
