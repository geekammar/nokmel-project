"use client";

import type { FormEvent, ReactNode } from "react";

/**
 * Merchant directory GET form that drops empty inputs before submitting so
 * URLs stay clean and shareable. Without JavaScript the form still submits
 * natively and the server-side filter reader ignores empty parameters.
 */
export function MerchantDirectoryForm({
  locale,
  className,
  role,
  children,
}: {
  locale: string;
  className: string;
  role?: string;
  children: ReactNode;
}) {
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const data = new FormData(form);
    let cleaned = false;
    for (const [key, value] of Array.from(data.entries())) {
      if (typeof value === "string" && value.trim() === "") {
        data.delete(key);
        cleaned = true;
      }
    }
    if (!cleaned) return;
    event.preventDefault();
    const query = new URLSearchParams(data as unknown as Record<string, string>).toString();
    window.location.assign(`/${locale}/admin/merchants${query ? `?${query}` : ""}`);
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
    </form>
  );
}
