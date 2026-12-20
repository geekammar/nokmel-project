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

async function readPublicRevision(request: typeof fetch, signal: AbortSignal): Promise<string | null> {
  try {
    const response = await request("/api/healthz", {
      cache: "no-store", credentials: "omit", redirect: "error", signal,
    });
    if (!response.ok) return null;
    const { sha }: { sha?: unknown } = await response.json();
    return typeof sha === "string" && /^[a-f0-9]{40}$/i.test(sha) ? sha.toLowerCase() : null;
  } catch {
    return null;
  }
}

async function statusOnly(request: typeof fetch, path: string, signal: AbortSignal): Promise<number | null> {
  try {
    return (await request(path, {
      method: "HEAD", cache: "no-store", credentials: "same-origin", redirect: "error", signal,
    })).status;
  } catch {
    return null;
  }
}

function accessFor(status: number | null, success: number): Access {
  if (status === success) return "allowed";
  if (status === 401 || status === 403) return "denied";
  return "unverified";
}

/** Chromium can signal online before its transport is ready. One short,
 * abortable delay keeps the second HEAD inside the original access deadline. */
async function waitForReconnectTransport(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>(resolve => {
    const timer = setTimeout(finish, 150);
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
  let status = await statusOnly(request, accessPath, signal);
  // A real HTTP response is authoritative even when it does not grant
  // access. Only lack of a response during reconnect merits another HEAD.
  if (status === null && !signal.aborted && canRetryTransport?.()) {
    await waitForReconnectTransport(signal);
    if (!signal.aborted && canRetryTransport()) {
      status = await statusOnly(request, accessPath, signal);
    }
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
    const legacy = await statusOnly(request, legacyPath, signal);
    return { revision, access: legacy === 404 && scope.conversations ? "denied" : accessFor(legacy, 200) };
  }
  return { revision, access: accessFor(status, 204) };
}
