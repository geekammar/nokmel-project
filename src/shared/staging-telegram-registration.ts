import { randomBytes } from "node:crypto";
import type { stagingManagedEnrollment } from "./staging-managed";

/**
 * Mode-aware planning for the operator manager-registration script.
 *
 * Registration stays read-only until `--stage-apply`/`--apply` is passed, and
 * the physical Telegram webhook write is only ever performed by an approved
 * operator. These helpers only decide what an apply may do and which ingress
 * probes prove each mode's boundary before any write happens.
 */

export type ManagerRegistrationIdentity = {
  purpose: "storefront" | "merchant";
  /** Where Telegram delivers manager updates (relay origin or the app itself). */
  origin: string;
  secret: string;
};

export type IngressProbe = {
  name: string;
  /** "app" probes APP_ORIGIN; "public-edge" probes the manager relay origin. */
  origin: "app" | "public-edge";
  path: string;
  /** Secret token header value; null omits the header. */
  secret: string | null;
  /** Relay edge proof header value; null omits the header. */
  edgeProof: string | null;
  expectStatus: number;
};

export type StageRegistrationDecision =
  | { allowed: true; mode: "relay" | "direct-test" | "discovery" }
  | { allowed: false; reason: "manager_staging_registration_disabled" | "manager_staging_registration_expired" };

type EnrollmentScope = NonNullable<ReturnType<typeof stagingManagedEnrollment>>;

/**
 * Replaces the single-mode gate in the registration script. Relay keeps its
 * exact existing contract; direct-test is admitted only while the approved,
 * unexpired, environment-validated direct window is active. Everything else
 * fails closed without a fallback to another mode.
 */
export function stageRegistrationDecision(scope: EnrollmentScope | null): StageRegistrationDecision {
  if (!scope) return { allowed: false, reason: "manager_staging_registration_disabled" };
  if (scope.mode === "relay") {
    if (!scope.edgeSecret) return { allowed: false, reason: "manager_staging_registration_disabled" };
    return { allowed: true, mode: "relay" };
  }
  if (scope.mode === "direct-test" || scope.mode === "discovery") {
    // stagingManagedEnrollment already re-validates approval and expiry
    // window on every call; a null scope never reaches this branch.
    return { allowed: true, mode: scope.mode };
  }
  return { allowed: false, reason: "manager_staging_registration_disabled" };
}

/**
 * Ingress probes per manager identity and enrollment mode. Probes are plain
 * POSTs of an empty `{update_id: 0}` update; they never register a webhook.
 *
 * Relay: the app behind the public edge must reject a wrong manager secret
 * (401), admit the right secret with a valid edge proof (200), the public
 * edge itself must reject operator traffic (403) and direct app access
 * without edge proof must fail closed (404).
 *
 * Direct-test: there is no edge. The app middleware must hide a wrong or
 * missing secret (404) and admit the exact manager secret (200).
 */
export function registrationIngressProbes(
  scope: EnrollmentScope | null,
  manager: ManagerRegistrationIdentity,
): IngressProbe[] {
  if (!scope) return [];
  const path = `/api/channels/managed/telegram/${manager.purpose}/webhook`;
  const wrong = randomBytes(32).toString("base64url");
  if (scope.mode === "relay") {
    if (!scope.edgeSecret) return [];
    return [
      { name: "wrong-secret-rejected", origin: "app", path, secret: wrong, edgeProof: scope.edgeSecret, expectStatus: 401 },
      { name: "valid-proof-admitted", origin: "app", path, secret: manager.secret, edgeProof: scope.edgeSecret, expectStatus: 200 },
      { name: "public-edge-rejects-operator", origin: "public-edge", path, secret: manager.secret, edgeProof: null, expectStatus: 403 },
      { name: "direct-access-without-proof", origin: "app", path, secret: manager.secret, edgeProof: null, expectStatus: 404 },
    ];
  }
  if (scope.mode === "direct-test" || scope.mode === "discovery") {
    return [
      { name: "wrong-secret-hidden", origin: "app", path, secret: wrong, edgeProof: null, expectStatus: 404 },
      { name: "missing-secret-hidden", origin: "app", path, secret: null, edgeProof: null, expectStatus: 404 },
      { name: "valid-secret-admitted", origin: "app", path, secret: manager.secret, edgeProof: null, expectStatus: 200 },
    ];
  }
  return [];
}
