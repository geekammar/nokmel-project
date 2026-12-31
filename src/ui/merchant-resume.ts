type Access = "allowed" | "denied" | "unverified";

const storePath = /^\/(?:ar|en)\/app\/stores\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\/|$)/i;
const threadPath = /^conversations(?:\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}))?\/?$/i;

/** Derive only recognized IDs from the current path, never a user-supplied URL. */
export function merchantScopeFromPath(pathname: string): { storeId: string; conversations?: true; threadId?: string } | null {
  const store = storePath.exec(pathname);
  if (!store) return null;
  const thread = threadPath.exec(pathname.slice(store[0].length));
  return thread ? { storeId: store[1], conversations: true, threadId: thread[1] } : { storeId: store[1] };
}

// Bound each independent request so a stalled mobile connection or public
// revision check cannot consume the entire foreground access deadline.
function boundedSignal(parent: AbortSignal, timeoutMs: number) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parent.aborted) abort();
  else parent.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parent.removeEventListener("abort", abort);
      controller.abort();
    },
  };
}

async function readPublicRevision(request: typeof fetch, signal: AbortSignal): Promise<string | null> {
  const deadline = boundedSignal(signal, 2500);
  try {
    const response = await request("/api/healthz", {
      cache: "no-store", credentials: "omit", redirect: "error", signal: deadline.signal,
    });
    if (!response.ok) return null;
    const { sha }: { sha?: unknown } = await response.json();
    return typeof sha === "string" && /^[a-f0-9]{40}$/i.test(sha) ? sha.toLowerCase() : null;
  } catch {
    return null;
  } finally {
    deadline.dispose();
  }
}

async function statusOnly(request: typeof fetch, path: string, signal: AbortSignal, method: "GET" | "HEAD" = "GET"): Promise<number | null> {
  const deadline = boundedSignal(signal, 4500);
  try {
    return (await request(path, {
      method, cache: "no-store", credentials: "same-origin", redirect: "error", signal: deadline.signal,
    })).status;
  } catch {
    return null;
  } finally {
    deadline.dispose();
  }
}

function accessFor(status: number | null, success: number): Access {
  if (status === success) return "allowed";
  if (status === 401 || status === 403) return "denied";
  return "unverified";
}

/** A foreground resume may race the mobile network. Never retry a denial. */
async function waitForTransport(signal: AbortSignal, delayMs: number): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>(resolve => {
    const timer = setTimeout(finish, delayMs);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
  });
}

export async function checkMerchantResume(
  request: typeof fetch, pathname: string, openedRevision: string | null, signal: AbortSignal,
  canRetryTransport?: () => boolean,
): Promise<{ revision: string | null; access: Access }> {
  const scope = merchantScopeFromPath(pathname);
  const query = new URLSearchParams();
  if (scope) query.set("storeId", scope.storeId);
  if (scope?.conversations) query.set("scope", "conversations");
  if (scope?.threadId) query.set("threadId", scope.threadId);
  const accessPath = "/api/auth/merchant-access" + (scope ? "?" + query.toString() : "");
  const health = readPublicRevision(request, signal);
  // Use the status-only GET so a mobile/edge HEAD conversion cannot strand a
  // valid session. 405 alone can indicate a previous deployment's HEAD-only
  // route. It is safe to ask that exact route; only its 204 is sufficient proof.
  let method: "GET" | "HEAD" = "GET";
  let status = await statusOnly(request, accessPath, signal);
  if (status === 405 && !signal.aborted && (!canRetryTransport || canRetryTransport())) {
    method = "HEAD";
    status = await statusOnly(request, accessPath, signal, method);
  }
  // Retry only temporary transport/server failures, never an access denial,
  // missing route, or rate-limit response. Each retry proves the same scope.
  const transient = (value: number | null) =>
    value === null || value === 408 || value === 500 || value === 502 ||
    value === 503 || value === 504;
  for (const delay of [200, 600]) {
    if (!transient(status) || signal.aborted || !canRetryTransport?.()) break;
    await waitForTransport(signal, delay);
    if (signal.aborted || !canRetryTransport()) break;
    status = await statusOnly(request, accessPath, signal, method);
  }
  if (status === 401 || status === 403) return { revision: null, access: "denied" };
  const revision = await health;
  if (status === 404 && scope && revision && openedRevision && revision !== openedRevision) {
    // A known different build may predate the status-only endpoint. Its
    // existing authorized reads verify the same scope. HEAD consumes neither
    // their JSON bodies nor a private document. A 404 never grants access.
    const store = `/api/stores/${scope.storeId}`;
    const legacyPath = scope.conversations ? `${store}/conversations${scope.threadId ? "/" + scope.threadId : ""}?limit=1`
      : `${store}/channel`;
    const legacy = await statusOnly(request, legacyPath, signal, "HEAD");
    return { revision, access: legacy === 404 && scope.conversations ? "denied" : accessFor(legacy, 200) };
  }
  return { revision, access: accessFor(status, 204) };
}
