"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { clearUncertainOperation, getUncertainEpoch, isUncertainTransportError, postJson } from "../../api";
import { errorMessage } from "../../error-message";
import { MerchantButton } from "../components/button";
import { MerchantIcon } from "../components/icons";
import { MerchantNotice } from "../components/status-indicator";

/**
 * Merchant v2 launch action for eligible Discovery draft owners.
 * Calls POST /api/stores/{storeId}/launch without claiming control over
 * orderIntakeEnabled (store lifecycle and order intake are separate contracts).
 */
export function MerchantLaunchStoreAction({
  locale,
  storeId,
  csrf,
  errors,
}: {
  locale: "ar" | "en";
  storeId: string;
  csrf: string;
  errors: Record<string, string>;
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [operationKey] = useState(() => crypto.randomUUID());

  async function handleLaunch() {
    if (pending || done) return;
    setPending(true);
    setError(null);
    const holdId = `store-launch:${storeId}`;
    const startEpoch = getUncertainEpoch();
    try {
      await postJson(
        `/api/stores/${storeId}/launch`,
        { operationKey },
        {
          csrf,
          uncertainHold: { id: holdId, scope: storeId, domain: "launch" },
        },
      );
      if (startEpoch !== getUncertainEpoch()) return;
      clearUncertainOperation(holdId);
      setDone(true);
      router.refresh();
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      if (!isUncertainTransportError(caught)) {
        clearUncertainOperation(holdId);
      }
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div data-merchant-v2="launch-action" style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <MerchantButton
        variant="primary"
        fullWidth
        loading={pending}
        disabled={done}
        onClick={() => void handleLaunch()}
      >
        <MerchantIcon name={done ? "checkCircle" : "rocket"} size={18} />
        <span>
          {done
            ? ar
              ? "تم نشر المتجر"
              : "Store launched"
            : pending
              ? ar
                ? "جارٍ نشر المتجر..."
                : "Launching store..."
              : ar
                ? "نشر المتجر"
                : "Launch store"}
        </span>
      </MerchantButton>
      {error ? (
        <MerchantNotice tone="error" icon="error" role="alert">
          {error}
        </MerchantNotice>
      ) : null}
    </div>
  );
}
