import type { ErrorCode } from "@/shared/error-codes";

export { errorCodes, type ErrorCode } from "@/shared/error-codes";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly field?: string;
  readonly retryAfterSeconds?: number;

  constructor(
    code: ErrorCode,
    status: number,
    options: { field?: string; retryAfterSeconds?: number } = {},
  ) {
    super(code);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.field = options.field;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}
