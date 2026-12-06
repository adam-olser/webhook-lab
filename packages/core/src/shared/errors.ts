/** One registry of stable error codes (rules §3.7). The API maps them to HTTP in one place. */
export const ERROR_CODES = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  LIMIT_REACHED: 403,
  DAILY_LIMIT_REACHED: 429,
  INVALID_SIGNATURE: 401,
  NOT_FOUND: 404,
  SOURCE_NOT_FOUND: 404,
  DELIVERY_NOT_REPLAYABLE: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  RATE_LIMITED: 429,
  TARGET_URL_REJECTED: 422,
  INTERNAL: 500,
} as const;
export type ErrorCode = keyof typeof ERROR_CODES;

/** Thrown only for exceptional cases; expected outcomes are values. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: unknown;
  constructor(code: ErrorCode, details?: unknown) {
    super(code);
    this.code = code;
    this.details = details;
  }
}
