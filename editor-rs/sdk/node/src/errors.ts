// The one error type of the bus, in a file of its own so that every other file may import it.

export type ErrorCode = "unknown-method" | "bad-params" | "not-found" | "denied" | "plugin-error" | "timeout" | "unavailable" | "cancelled";

/** Every code of the protocol (CONTRACT.md, "Envelope" and "Asset sources and importers: Errors"). */
export const ERROR_CODES: readonly ErrorCode[] = ["unknown-method", "bad-params", "not-found", "denied", "plugin-error", "timeout", "unavailable", "cancelled"];

/** An error answer from the editor or from another plugin; throw one from a service method to answer that code. */
export class BusError extends Error {
  code: ErrorCode | string;
  constructor(code: ErrorCode | string, message = "") {
    super(message || code);
    this.name = "BusError";
    this.code = code;
  }
}
