import type { ClassificationRecord, ListingRecord } from "./records";

/** Small helpers that keep the dataset files short and readable. */

export const gics = (code: string, label: string): ClassificationRecord => ({ scheme: "GICS", code, label });

/** SIC codes as assigned by the SEC on EDGAR. */
export const sic = (code: string, label: string): ClassificationRecord => ({ scheme: "SIC", code, label });

export const listed = (exchange: string, symbol: string): ListingRecord => ({ exchange, symbol, kind: "ordinary" });

export const adr = (exchange: string, symbol: string): ListingRecord => ({ exchange, symbol, kind: "depositary-receipt" });
