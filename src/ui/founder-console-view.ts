export type StoreLifecycle = "draft" | "active" | "suspended";
export type ControlCommand = "activate" | "pause" | "resume";
export type EffectiveAcceptance = "accepting" | "paused" | "draft" | "suspended";
export type ReadinessKey = "identity" | "catalog" | "buyerLink";

export type ReadinessFacts = {
  storefrontIdentityConfigured: boolean;
  hasPublishedCatalogItem: boolean;
  hasVerifiedBuyerLink: boolean;
};

export type ControlIntent = {
  command: ControlCommand;
  expectedRevision: number;
  operationKey: string;
};

export function availableControlAction(
  lifecycleStatus: StoreLifecycle,
  orderIntakeEnabled: boolean,
): ControlCommand | null {
  if (lifecycleStatus === "draft") return "activate";
  if (lifecycleStatus === "active") return orderIntakeEnabled ? "pause" : "resume";
  return null;
}

export function effectiveAcceptance(
  lifecycleStatus: StoreLifecycle,
  orderIntakeEnabled: boolean,
): EffectiveAcceptance {
  if (lifecycleStatus === "suspended") return "suspended";
  if (lifecycleStatus === "draft") return "draft";
  return orderIntakeEnabled ? "accepting" : "paused";
}

export function missingReadiness(readiness: ReadinessFacts | null): ReadinessKey[] | null {
  if (!readiness) return null;
  const missing: ReadinessKey[] = [];
  if (!readiness.storefrontIdentityConfigured) missing.push("identity");
  if (!readiness.hasPublishedCatalogItem) missing.push("catalog");
  if (!readiness.hasVerifiedBuyerLink) missing.push("buyerLink");
  return missing;
}

export function isReady(readiness: ReadinessFacts | null): boolean {
  return readiness !== null && missingReadiness(readiness)?.length === 0;
}

/**
 * A command key belongs to one command and store revision. Reusing the same
 * key is safe for network and step-up retries; a changed command or revision
 * always gets a new key so a stale decision can never be replayed.
 */
export function resolveControlIntent(
  current: ControlIntent | null,
  command: ControlCommand,
  expectedRevision: number,
  newOperationKey: string,
): ControlIntent {
  if (current?.command === command && current.expectedRevision === expectedRevision) return current;
  return { command, expectedRevision, operationKey: newOperationKey };
}

export type ControlSnapshotSource = "props" | "get";

/**
 * Reconcile incoming server-prop or GET control snapshots monotonically within
 * a store boundary. A prop change for a different store resets retained state,
 * while an out-of-order GET for another store or an older revision is ignored.
 */
export function reconcileControlSnapshot<
  T extends { storeId: string; orderIntakeRevision: number },
>(
  retained: T,
  incoming: T,
  source: ControlSnapshotSource,
): T {
  if (incoming.storeId !== retained.storeId) {
    return source === "props" ? incoming : retained;
  }
  return incoming.orderIntakeRevision > retained.orderIntakeRevision ? incoming : retained;
}

const cairoDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Current Cairo calendar date (YYYY-MM-DD) matching discovery attention dates. */
export function currentCairoDate(now: Date = new Date()): string {
  const parts = Object.fromEntries(
    cairoDateFormatter.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function isPastCairoDate(dueDate: string | null, todayCairo: string): boolean {
  return Boolean(dueDate && dueDate < todayCairo);
}
