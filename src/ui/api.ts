export class ApiClientError extends Error {
  readonly code: string;
  readonly field?: string;

  constructor(code: string, field?: string) {
    super(code);
    this.name = "ApiClientError";
    this.code = code;
    this.field = field;
  }
}

export function readCookie(name: string): string | undefined {
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const value = part.trim();
    if (value.startsWith(prefix)) return decodeURIComponent(value.slice(prefix.length));
  }
  return undefined;
}

export async function postJson<T>(
  url: string,
  body: unknown,
  options: { csrf?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options.csrf) headers["x-nokmel-csrf"] = options.csrf;
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store",
  });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiClientError("internal");
  }
  if (!response.ok) {
    const error = (payload as { error?: { code?: unknown; field?: unknown } }).error;
    throw new ApiClientError(
      typeof error?.code === "string" ? error.code : "internal",
      typeof error?.field === "string" ? error.field : undefined,
    );
  }
  return payload as T;
}
