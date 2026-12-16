/**
 * Error type shared by the server modules. It carries an HTTP status for the
 * phone, a machine-readable code the phone turns into a friendly message, and
 * (optionally) the raw upstream detail, which is only ever logged on the server.
 */
export class DirectorError extends Error {
  constructor(status, code, message, detail = "") {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}
