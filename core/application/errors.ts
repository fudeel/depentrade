export class ApplicationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class CompanyNotFoundError extends ApplicationError {
  constructor(readonly companyId: string) {
    super(`Company "${companyId}" was not found`);
  }
}

/** The data source returned references that do not resolve (e.g. a supplier id with no company). */
export class DataIntegrityError extends ApplicationError {}
