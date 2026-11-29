export function errorMessage(errors: Record<string, string>, code: string): string {
  return errors[code] ?? errors.internal;
}
