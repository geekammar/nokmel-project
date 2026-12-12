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

/**
 * Keep the highest observed revision so an older in-flight refresh can never
 * overwrite newer authoritative state.
 */
export function selectLatestControlState<T extends { orderIntakeRevision: number }>(
  current: T,
  incoming: T,
): T {
  return incoming.orderIntakeRevision > current.orderIntakeRevision ? incoming : current;
}
