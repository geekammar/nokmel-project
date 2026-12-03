"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import type { IdentityCopy } from "@/i18n/identity";

export function DisableUserButton({
  userId,
  csrf,
  copy,
  errors,
}: {
  userId: string;
  csrf: string;
  copy: IdentityCopy["admin"];
  errors: IdentityCopy["errors"];
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);

  async function disable() {
    if (submitting.current) return;
    if (!window.confirm(copy.confirmDisable)) return;
    submitting.current = true;
    setPending(true);
    setError(null);
    try {
      await postJson(`/api/admin/users/${userId}/disable`, {}, { csrf });
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <span className="inline-action">
      <button className="button button-small button-secondary" type="button" onClick={disable} disabled={pending}>
        {pending ? copy.disabling : copy.disable}
      </button>
      {error ? <span className="inline-error" role="alert">{error}</span> : null}
    </span>
  );
}
