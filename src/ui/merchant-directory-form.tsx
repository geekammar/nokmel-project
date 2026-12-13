"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

/**
 * Merchant directory GET form that normalizes inputs, strips empty/default
 * parameters, validates date ranges before navigating, and routes via Next.js
 * App Router without losing progressive-enhancement native GET support.
 */
export function MerchantDirectoryForm({
  locale,
  className,
  role,
  invalidMessage,
  children,
}: {
  locale: string;
  className: string;
  role?: string;
  invalidMessage?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (formError) errorRef.current?.focus();
  }, [formError]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const form = event.currentTarget;
    const data = new FormData(form);
    const params = new URLSearchParams();

    for (const [key, value] of data.entries()) {
      if (typeof value !== "string") continue;
      const normalized = key === "q" ? value.trim() : value;
      if (normalized === "") {
        if (key === "q") {
          const control = form.elements.namedItem("q");
          if (control instanceof HTMLInputElement) control.value = "";
        }
        continue;
      }
      if (key === "archive" && normalized === "active") continue;
      if (key === "q") {
        const control = form.elements.namedItem("q");
        if (control instanceof HTMLInputElement) control.value = normalized;
      }
      params.set(key, normalized);
    }

    const followUp = params.get("followUp");
    const from = params.get("followUpFrom");
    const through = params.get("followUpThrough");
    if ((from && through && from > through) || (followUp === "unset" && (from || through))) {
      setFormError(invalidMessage ?? "Invalid filters.");
      return;
    }

    const details = form.closest("details");
    if (details) details.open = false;

    const query = params.toString();
    router.push(`/${locale}/admin/merchants${query ? `?${query}` : ""}`);
  }

  return (
    <form
      className={className}
      role={role}
      method="get"
      action={`/${locale}/admin/merchants`}
      onSubmit={onSubmit}
    >
      {children}
      {formError ? (
        <p ref={errorRef} className="form-error merchant-filter-error" role="alert" tabIndex={-1}>
          {formError}
        </p>
      ) : null}
    </form>
  );
}
