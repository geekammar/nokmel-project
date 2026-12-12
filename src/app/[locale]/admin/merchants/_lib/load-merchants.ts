import "server-only";

import { unstable_rethrow } from "next/navigation";
import type { Database } from "@/db/types";
import { AppError, type ErrorCode } from "@/modules/identity";
import {
  listDiscoveryAttention,
  listDiscoveryProfiles,
  type DiscoveryAttention,
  type DiscoveryPage,
  type DiscoverySummary,
} from "@/modules/merchant-discovery";
import { readDirectoryFilters } from "@/ui/merchant-discovery-view";

const authFailureCodes = new Set<ErrorCode>([
  "forbidden",
  "account_disabled",
  "invalid_credentials",
  "mfa_invalid",
  "mfa_expired",
  "mfa_activation_expired",
  "mfa_step_up_required",
  "mfa_enrollment_required",
  "csrf_rejected",
  "origin_rejected",
  "membership_revoked",
  "rate_limited",
]);

function rethrowNonOperationalError(error: unknown): void {
  unstable_rethrow(error);
  if (error instanceof AppError && (error.status === 401 || error.status === 403 || authFailureCodes.has(error.code))) {
    throw error;
  }
}

export type MerchantsDirectoryLoadResult = {
  page: DiscoveryPage<DiscoverySummary> | null;
  attention: DiscoveryAttention[];
  effectiveFilters: URLSearchParams;
  invalidQuery: boolean;
  ignoredQueryParams: boolean;
  unavailable: boolean;
  attentionUnavailable: boolean;
};

/**
 * Load directory and attention projections for the Founder merchants page.
 * Preserves fail-closed behavior for auth/control-flow exceptions while surfacing
 * operational read failures per section without mixing effective query state.
 */
export async function loadMerchantsDirectoryPage(
  db: Database,
  sessionToken: string | undefined,
  rawQuery: Record<string, string | string[] | undefined>,
): Promise<MerchantsDirectoryLoadResult> {
  const { params: filters, invalid: invalidFilters } = readDirectoryFilters(rawQuery);
  let effectiveFilters = filters;
  let page: DiscoveryPage<DiscoverySummary> | null = null;
  let invalidQuery = false;
  let unavailable = false;

  try {
    page = await listDiscoveryProfiles(db, sessionToken, filters);
  } catch (error) {
    rethrowNonOperationalError(error);
    if (error instanceof AppError && error.code === "invalid_input") {
      invalidQuery = true;
      effectiveFilters = new URLSearchParams();
      try {
        page = await listDiscoveryProfiles(db, sessionToken, { limit: 20 });
      } catch (fallbackError) {
        rethrowNonOperationalError(fallbackError);
        unavailable = true;
        page = null;
      }
    } else {
      unavailable = true;
      page = null;
    }
  }

  let attention: DiscoveryAttention[] = [];
  let attentionUnavailable = false;
  try {
    attention = await listDiscoveryAttention(db, sessionToken);
  } catch (error) {
    rethrowNonOperationalError(error);
    attentionUnavailable = true;
  }

  const hasEffectiveParams = effectiveFilters.toString() !== "";
  return {
    page,
    attention,
    effectiveFilters,
    invalidQuery: invalidQuery || (invalidFilters && !hasEffectiveParams),
    ignoredQueryParams: !invalidQuery && invalidFilters && hasEffectiveParams,
    unavailable,
    attentionUnavailable,
  };
}
