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
  options: { timeoutMs?: number; headers?: Readonly<Record<string, string>> } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: options.headers,
      credentials: "same-origin",
      cache: "no-store",
      signal: options.timeoutMs ? AbortSignal.timeout(options.timeoutMs) : undefined,
    });
  } catch {
    throw new ApiClientError("network");
  }
  return parseResponse<T>(response);
}

// Memory only. Used by the voluntary release-reopen action, never for retries.
// Strictly separates active HTTP requests from settled-but-uncertain recovery holds.
let pendingStoreWrites = 0;
const pendingStoreWriteListeners = new Set<() => void>();
function notifyPendingStoreWrites() {
  for (const listener of pendingStoreWriteListeners) listener();
}
export function hasPendingStoreWrite(): boolean { return pendingStoreWrites > 0; }
export function subscribePendingStoreWrite(listener: () => void): () => void {
  pendingStoreWriteListeners.add(listener);
  return () => { pendingStoreWriteListeners.delete(listener); };
}

export type UncertainOperationDomain =
  | "orders"
  | "payment_review"
  | "conversations"
  | "telegram"
  | "media_upload"
  | "catalog"
  | "settings"
  | "payments"
  | "shipping"
  | "launch";

export type UncertainOperationEntry = {
  id: string;
  scope: string;
  domain: UncertainOperationDomain;
};

// Monotonically incremented whenever clearAllUncertainOperations() runs
// (logout / session invalidation / CSRF change / security reauth). Async
// callers capture this before dispatch so late responses can never
// re-register or clear holds across a session boundary.
let recoveryEpoch = 0;
let nextHoldToken = 0;
export function getUncertainEpoch(): number {
  return recoveryEpoch;
}

const uncertainOperations = new Map<string, UncertainOperationEntry>();
const uncertainHoldTokens = new Map<string, string>();
const uncertainListeners = new Set<() => void>();
function notifyUncertainOperations() {
  for (const listener of uncertainListeners) listener();
}
export function setUncertainOperation(entry: UncertainOperationEntry, expectedEpoch?: number): void {
  if (expectedEpoch !== undefined && expectedEpoch !== recoveryEpoch) return;
  const prev = uncertainOperations.get(entry.id);
  if (prev && prev.scope === entry.scope && prev.domain === entry.domain) return;
  uncertainOperations.set(entry.id, entry);
  if (!uncertainHoldTokens.has(entry.id)) {
    nextHoldToken += 1;
    uncertainHoldTokens.set(entry.id, `h${nextHoldToken}`);
  }
  notifyUncertainOperations();
}
export function clearUncertainOperation(id: string, expectedEpoch?: number): void {
  if (expectedEpoch !== undefined && expectedEpoch !== recoveryEpoch) return;
  uncertainHoldTokens.delete(id);
  if (!uncertainOperations.delete(id)) return;
  notifyUncertainOperations();
}
export function clearAllUncertainOperations(): void {
  recoveryEpoch += 1;
  uncertainHoldTokens.clear();
  if (uncertainOperations.size === 0) return;
  uncertainOperations.clear();
  notifyUncertainOperations();
}
export function hasUncertainHoldId(id: string): boolean {
  return uncertainOperations.has(id);
}
export function hasUncertainOperation(scope?: string | null): boolean {
  if (uncertainOperations.size === 0 || !scope) return false;
  for (const entry of uncertainOperations.values()) {
    if (entry.scope === scope) return true;
  }
  return false;
}
/**
 * Returns true if ANY store OTHER than `activeScope` has an unresolved
 * uncertain hold in this tab. Intentionally returns a boolean only so
 * callers never leak store names, IDs, or operation domains across stores.
 */
export function hasOtherScopeUncertainOperation(activeScope?: string | null): boolean {
  if (uncertainOperations.size === 0) return false;
  for (const entry of uncertainOperations.values()) {
    if (!activeScope || entry.scope !== activeScope) return true;
  }
  return false;
}
/**
 * Tab-global guard for optional navigation/refresh fallbacks. Returns false if
 * ANY store write is still pending or ANY store (active or other) holds an
 * unresolved uncertain operation in memory. Never blocks security reauth.
 */
export function canReloadSafely(scope?: string | null): boolean {
  return (
    !hasPendingStoreWrite() &&
    !hasUncertainOperation(scope) &&
    !hasOtherScopeUncertainOperation(scope)
  );
}
/**
 * Opaque, non-leaking signature representing the exact set of holds outside
 * `activeScope`. SafeUpdateSheetV2 binds its explicit acknowledgment checkbox
 * to this signature so a newly added hold in another store requires fresh consent.
 */
export function getOtherScopeHoldSignature(activeScope?: string | null): string {
  if (uncertainOperations.size === 0) return "";
  const tokens: string[] = [];
  for (const [id, entry] of uncertainOperations.entries()) {
    if (!activeScope || entry.scope !== activeScope) {
      tokens.push(uncertainHoldTokens.get(id) ?? "");
    }
  }
  return tokens.filter(Boolean).sort().join(",");
}
/** Returns a referentially stable comma-joined list of uncertain domains for `scope`. */
export function getUncertainDomainsKey(scope?: string | null): string {
  if (!scope || uncertainOperations.size === 0) return "";
  const domains = new Set<string>();
  for (const entry of uncertainOperations.values()) {
    if (entry.scope === scope) domains.add(entry.domain);
  }
  return Array.from(domains).sort().join(",");
}
export function subscribeUncertainOperations(listener: () => void): () => void {
  uncertainListeners.add(listener);
  return () => { uncertainListeners.delete(listener); };
}

export function isUncertainTransportError(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) return true;
  return error.code === "network" || error.code === "internal";
}

export async function postJson<T>(
  url: string,
  body: unknown,
  options: {
    csrf?: string;
    timeoutMs?: number;
    uncertainHold?: UncertainOperationEntry;
  } = {},
): Promise<T> {
  // A known-offline attempt is different from losing a response after sending.
  // Block merchant writes before fetch; never queue or replay them on reconnect.
  if (url.startsWith("/api/stores/") && typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new ApiClientError("offline_before_send");
  }
  const storeWrite = url.startsWith("/api/stores/");
  const startEpoch = recoveryEpoch;
  if (storeWrite) {
    pendingStoreWrites += 1;
    notifyPendingStoreWrites();
  }
  try {
    return await sendJson<T>(url, body, options);
  } catch (error) {
    // Register the uncertain hold SYNCHRONOUSLY before `finally` decrements
    // `pendingStoreWrites`, closing the race window where M89 could reload
    // between request failure and React effect commit.
    if (
      storeWrite &&
      options.uncertainHold &&
      startEpoch === recoveryEpoch &&
      isUncertainTransportError(error)
    ) {
      setUncertainOperation(options.uncertainHold, startEpoch);
    }
    throw error;
  } finally {
    if (storeWrite) {
      pendingStoreWrites -= 1;
      notifyPendingStoreWrites();
    }
  }
}

/**
 * Narrow, single-purpose helper for managed-bot status polling (`action: "status"`).
 * Verified read-only in `src/modules/channels/managed-bot-provisioning.ts`:
 * when `start === false`, zero DB writes and zero Telegram requests occur.
 * Intentionally NOT a generic `trackWrite: false` option so write guards cannot be bypassed.
 */
export async function postReadOnlyManagedBotStatus<T>(
  storeId: string,
  purpose: "storefront" | "merchant",
  options: { csrf?: string; timeoutMs?: number } = {},
): Promise<T> {
  const url = `/api/stores/${encodeURIComponent(storeId)}/managed-bots/${purpose}`;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new ApiClientError("offline_before_send");
  }
  return sendJson<T>(url, { action: "status" }, options);
}

async function sendJson<T>(url: string, body: unknown, options: { csrf?: string; timeoutMs?: number }): Promise<T> {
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
