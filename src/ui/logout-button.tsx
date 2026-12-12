"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";

export function LogoutButton({
  locale,
  csrf,
  label,
  errors,
  founder = false,
}: {
  locale: string;
  csrf: string;
  label: string;
  errors: Record<string, string>;
  founder?: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setPending(true);
    setError(null);
    try {
      await postJson("/api/auth/logout", {}, { csrf });
      router.replace(founder ? `/${locale}/admin/login` : `/${locale}/login`);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setPending(false);
    }
  }

  return (
    <span className="inline-action">
      <button className="button button-secondary" type="button" onClick={submit} disabled={pending}>
        {label}
      </button>
      {error ? <span className="inline-error" role="alert">{error}</span> : null}
    </span>
  );
}
