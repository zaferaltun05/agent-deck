/** An error the user can act on. `code` is translated by the interface. */
export class DeckError extends Error {
  readonly code: string;
  readonly status: number;
  readonly detail: unknown;

  constructor(code: string, detail?: unknown, status = 400) {
    super(detail === undefined ? code : `${code}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
    this.code = code;
    this.detail = detail;
    this.status = status;
  }
}
