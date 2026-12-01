/** Base class for every error raised by the domain model. */
export class DomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** Raised when an entity or value object would be created in an invalid state. */
export class InvariantViolationError extends DomainError {}

export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new InvariantViolationError(message);
  }
}
