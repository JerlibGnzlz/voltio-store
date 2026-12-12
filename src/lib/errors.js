/** Error con mensaje seguro para mostrar al usuario. */
export class UserError extends Error {}
/** Error HTTP controlado. */
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
