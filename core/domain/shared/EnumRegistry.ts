import { InvariantViolationError, invariant } from "./errors";

/**
 * Backing store for "type-safe enum" classes (Criticality, Exchange, ...).
 * Each enum class owns one registry, so lookups by id are validated and
 * new members can be added without touching the code that consumes them.
 */
export class EnumRegistry<T extends { readonly id: string }> {
  private readonly items = new Map<string, T>();

  constructor(private readonly typeName: string) {}

  get size(): number {
    return this.items.size;
  }

  register(item: T): T {
    invariant(!this.items.has(item.id), `Duplicate ${this.typeName} "${item.id}"`);
    this.items.set(item.id, item);
    return item;
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  get(id: string): T {
    const item = this.items.get(id);
    if (!item) {
      const known = [...this.items.keys()].join(", ");
      throw new InvariantViolationError(`Unknown ${this.typeName} "${id}". Expected one of: ${known}`);
    }
    return item;
  }

  all(): readonly T[] {
    return [...this.items.values()];
  }
}
