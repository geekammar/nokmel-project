export function isUniqueViolation(error: unknown): boolean {
  return hasPostgresCode(error, "23505");
}

export function isCheckViolation(error: unknown): boolean {
  return hasPostgresCode(error, "23514");
}

export function isForeignKeyViolation(error: unknown): boolean {
  return hasPostgresCode(error, "23503");
}

function hasPostgresCode(error: unknown, code: string): boolean {
  let current: unknown = error;
  while (current && typeof current === "object") {
    if ("code" in current && (current as { code?: unknown }).code === code) return true;
    current = "cause" in current ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}
