"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { PaymentsCopy } from "@/i18n/payments";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { StateMessage } from "./state-message";

type Settings = { enabled: boolean; revision: number };

export function CashOnDeliverySettingsPanel({
  storeId, settings, walletEnabled, csrf, copy, errors, disabled, unavailableNote,
}: {
  storeId: string;
  settings: Settings;
  walletEnabled: boolean;
  csrf: string;
  copy: PaymentsCopy["cod"];
  errors: Record<string, string>;
  disabled: boolean;
  unavailableNote?: string;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(settings);
  const [enabled, setEnabled] = useState(settings.enabled);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSaved, setShowSaved] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || pending || enabled === saved.enabled) return;
    setPending(true);
    setError(null);
    setShowSaved(false);
    try {
      const result = await postJson<{ settings: Settings }>(
        `/api/stores/${storeId}/cash-on-delivery`,
        { enabled, expectedRevision: saved.revision },
        { csrf },
      );
      setSaved(result.settings);
      setEnabled(result.settings.enabled);
      setShowSaved(true);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="form-card" onSubmit={save}>
      <h2>{copy.title}</h2>
      <p className="muted">{unavailableNote ?? copy.description}</p>
      <label className="check-field">
        <input type="checkbox" checked={enabled} disabled={disabled || pending}
          onChange={(event) => {
            setEnabled(event.target.checked);
            setShowSaved(false);
            setError(null);
          }} />
        <span>{copy.enabled}</span>
      </label>
      {!unavailableNote && !enabled && !walletEnabled ? <p className="form-notice">{copy.noMethods}</p> : null}
      {!disabled ? (
        <button type="submit" className="button" disabled={pending || saved.enabled === enabled}>{copy.save}</button>
      ) : null}
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {showSaved ? <StateMessage kind="success">{copy.saved}</StateMessage> : null}
    </form>
  );
}
