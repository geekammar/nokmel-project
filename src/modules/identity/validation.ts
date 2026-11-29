import { AppError } from "./errors";

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_BYTES = 256;

export function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") throw new AppError("invalid_input", 400, { field: "email" });
  const email = value.trim().toLowerCase();
  if (
    email.length === 0 ||
    email.length > EMAIL_MAX_LENGTH ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    /[\u0000-\u001f\u007f]/.test(email)
  ) {
    throw new AppError("invalid_input", 400, { field: "email" });
  }
  return email;
}

export function assertPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < PASSWORD_MIN_LENGTH) {
    throw new AppError("invalid_input", 400, { field: "password" });
  }
  if (Buffer.byteLength(value, "utf8") > PASSWORD_MAX_BYTES) {
    throw new AppError("invalid_input", 400, { field: "password" });
  }
  return value;
}

export function assertBoundedText(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number,
): string {
  if (typeof value !== "string") throw new AppError("invalid_input", 400, { field });
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length < minimum || text.length > maximum || /[\u0000-\u001f\u007f]/.test(text)) {
    throw new AppError("invalid_input", 400, { field });
  }
  return text;
}

export function assertUuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new AppError("invalid_input", 400, { field });
  }
  return value.toLowerCase();
}
