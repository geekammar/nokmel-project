"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";
import type { IdentityCopy } from "@/i18n/identity";

export function RevokeInvitationButton({
  invitationId,
  locale,
  csrf,
  copy,
  errors,
}: {
  invitationId: string;
  locale: "ar" | "en";
  csrf: string;
  copy: IdentityCopy["admin"];
  errors: IdentityCopy["errors"];
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const stepUp = useFounderStepUp(trigger);

  async function revoke() {
    if (!window.confirm(copy.confirmRevoke)) return;
    setPending(true);
    setError(null);
    stepUp.reset();
    try {
      await postJson(`/api/admin/invitations/${invitationId}/revoke`, {}, { csrf });
      router.refresh();
    } catch (caught) {
      if (stepUp.handleError(caught)) return;
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <span className="inline-action">
        <button ref={trigger} className="button button-small button-secondary" type="button" onClick={revoke} disabled={pending}>
          {pending ? copy.revoking : copy.revoke}
        </button>
        {error ? <span className="inline-error" role="alert">{error}</span> : null}
      </span>
      {stepUp.required ? (
        <FounderStepUp locale={locale} errors={errors} csrf={csrf}
          onVerified={stepUp.verified} onCancel={stepUp.cancelled} />
      ) : null}
      {stepUp.notice ? <FounderStepUpNotice locale={locale} notice={stepUp.notice} /> : null}
    </>
  );
}
