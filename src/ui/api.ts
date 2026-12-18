export class ApiClientError extends Error {
  readonly code: string;
  readonly field?: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, field?: string, details?: Record<string, unknown>) {
    super(code);
    this.name = "ApiClientError";
    this.code = code;
    this.field = field;
    this.details = details;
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

async function parseResponse<T>(response: Response): Promise<T> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiClientError("internal");
  }
  if (!response.ok) {
    const error = (payload as { error?: { code?: unknown; field?: unknown; details?: unknown } }).error;
    throw new ApiClientError(
      typeof error?.code === "string" ? error.code : "internal",
      typeof error?.field === "string" ? error.field : undefined,
      typeof error?.details === "object" && error.details !== null
        ? (error.details as Record<string, unknown>)
        : undefined,
    );
  }
  return payload as T;
}

export async function getJson<T>(
  url: string,
  options: { timeoutMs?: number } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined,
    });
  } catch {
    throw new ApiClientError("network");
  }
  return parseResponse<T>(response);
}

export async function postJson<T>(
  url: string,
  body: unknown,
  options: { csrf?: string; timeoutMs?: number } = {},
): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options.csrf) headers["x-nokmel-csrf"] = options.csrf;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      signal: options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined,
    });
  } catch {
    // The request never reached a response (offline, DNS, dropped connection
    // or timeout). Callers keep the form input; the message says so.
    throw new ApiClientError("network");
  }
  return parseResponse<T>(response);
}
