import { connection } from "next/server";
import { getApplication } from "@/core/container";
import { PriceForecastPresenter } from "@/core/presentation/PriceForecastPresenter";
import type { PriceForecastView } from "@/core/presentation/view-models";
import { getDependencyChainView } from "./dependency-chain";

/*
 * Bridge to the depentrade_ml forecast service. Forecasts depend on the request's
 * UTC date and on live service state, so this always runs at request time and is
 * never part of the static shell; issued estimates are cached by the adapter instead.
 */

/** View model for the company's forecast panel; null when the service does not cover it. */
export async function getPriceForecastView(companyId: string): Promise<PriceForecastView | null> {
  await connection();
  const [reading, chain] = await Promise.all([
    getApplication().getPriceForecast.execute({ companyId, now: new Date() }),
    getDependencyChainView(companyId),
  ]);
  return new PriceForecastPresenter().present(reading, chain);
}
