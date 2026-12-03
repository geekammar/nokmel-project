"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import type { IdentityCopy } from "@/i18n/identity";

export function ReplaceInvitationButton({
  invitationId,
  email,
  storeId,
  locale,
  csrf,
  copy,
  errors,
}: {
  invitationId: string;
  email: string;
  storeId: string;
  locale: "ar" | "en";
  csrf: string;
  copy: IdentityCopy["admin"];
  errors: IdentityCopy["errors"];
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);

  async function replace() {
    if (submitting.current) return;
    if (!window.confirm(copy.confirmReplace)) return;
    submitting.current = true;
    setPending(true);
    setError(null);
    try {
      await postJson(`/api/admin/invitations/${invitationId}/revoke`, {}, { csrf });
      router.push(
        `/${locale}/admin/stores/${storeId}?reuseInvitation=${invitationId}&replaced=1#invite-form`,
      );
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <span className="inline-action">
      <button
        className="button button-small button-secondary"
        type="button"
        onClick={replace}
        disabled={pending}
        aria-label={`${copy.replace} — ${email}`}
      >
        {pending ? copy.replacing : copy.replace}
      </button>
      {error ? <span className="inline-error" role="alert">{error}</span> : null}
    </span>
  );
}
