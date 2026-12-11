"use client";

import { useState } from "react";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { getJson } from "./api";

export type EvidenceScope = { storeId: string | null; storeName: string | null; archivedAt: string | null; revision: number };

export function useEvidenceScope(profileId: string, scope: EvidenceScope, needsStore = false) {
  const [reviewed, setReviewed] = useState(scope);
  const [refreshed, setRefreshed] = useState(scope);
  const current = refreshed.revision >= scope.revision ? refreshed : scope;
  const changed = current.storeId !== reviewed.storeId;
  const eligible = !current.archivedAt && (!needsStore || current.storeId !== null);

  async function refresh() {
    try {
      const { profile } = await getJson<{ profile: EvidenceScope }>(
        `/api/admin/merchants/${profileId}`, { timeoutMs: 10_000 },
      );
      setRefreshed(profile);
      return true;
    } catch {
      return false;
    }
  }

  return {
    expectedStoreId: reviewed.storeId,
    eligible,
    changed,
    current,
    refresh,
    accept: () => setReviewed(current),
  };
}

export function EvidenceScopeNotice({
  copy, scope,
}: {
  copy: MerchantDiscoveryCopy;
  scope: ReturnType<typeof useEvidenceScope>;
}) {
  return (
    <div className="form-note">
      {scope.changed ? <p role="alert">{copy.common.changedScope}</p> : null}
      <p>{copy.common.evidenceScope}: <bdi>{scope.current.storeId
        ? scope.current.storeName ?? copy.common.unknown
        : copy.common.profileOnly}</bdi></p>
      {scope.changed && scope.eligible ? (
        <button type="button" className="button button-secondary" onClick={scope.accept}>
          {copy.common.acceptScope}
        </button>
      ) : null}
    </div>
  );
}
