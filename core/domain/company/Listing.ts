import { invariant } from "../shared/errors";
import type { Exchange } from "./Exchange";

export type SecurityKind = "ordinary" | "depositary-receipt";

/** A tradable security of a company on one exchange. */
export class Listing {
  private constructor(
    readonly exchange: Exchange,
    readonly symbol: string,
    readonly kind: SecurityKind,
  ) {}

  static create(exchange: Exchange, symbol: string, kind: SecurityKind = "ordinary"): Listing {
    const normalized = symbol.trim().toUpperCase();
    invariant(normalized.length > 0, `Listing on ${exchange.id} needs a symbol`);
    return new Listing(exchange, normalized, kind);
  }

  get displaySymbol(): string {
    return `${this.exchange.displayCode}:${this.symbol}`;
  }

  get isUnitedStates(): boolean {
    return this.exchange.isUnitedStates;
  }

  get isDepositaryReceipt(): boolean {
    return this.kind === "depositary-receipt";
  }
}
