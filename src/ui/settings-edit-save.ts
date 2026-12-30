"use client";

import { useState } from "react";
import { clearUncertainOperation, getUncertainEpoch } from "./api";
import { editHoldId, useMerchantEditSave } from "./merchant-edit-save";
import { useWorkspaceSlot } from "./workspace-drafts";

/**
 * Settings drafts survive navigation within the same merchant workspace. Do
 * not forget an unconfirmed request just because its form was unmounted.
 * A returning copy exposes an explicit review/dismiss resolution path; never
 * persist or silently resend the old mutation.
 */
export function useSettingsEditSave<T extends { id: string; storeId: string; revision: number }>({
  endpoint, storeId, csrf,
}: { endpoint: string; storeId: string; csrf: string }) {
  const slot = useWorkspaceSlot<boolean>(`settings-review:${endpoint}`);
  const [requiresFreshTab, setRequiresFreshTab] = useState(() => slot.read() === true);
  const edit = useMerchantEditSave<T>({ endpoint, storeId, id: storeId, csrf, resultKey: "settings" });
  type EditBody = Parameters<typeof edit.save>[0];
  return {
    ...edit,
    blocked: (body: EditBody) => requiresFreshTab || edit.blocked(body),
    recovery: requiresFreshTab ? { kind: "review" } as const : edit.recovery,
    acknowledgeReview() {
      slot.clear();
      clearUncertainOperation(editHoldId(endpoint));
      setRequiresFreshTab(false);
      edit.abandon();
    },
    async save(body: EditBody) {
      if (requiresFreshTab || edit.blocked(body)) return { kind: "ignored" } as const;
      const startEpoch = getUncertainEpoch();
      slot.write(true);
      const reply = await edit.save(body);
      if (startEpoch !== getUncertainEpoch()) return { kind: "ignored" } as const;
      if (reply.kind === "saved" || reply.kind === "error") slot.clear();
      return reply;
    },
  };
}
