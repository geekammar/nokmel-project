"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { PaymentsCopy } from "@/i18n/payments";
import { errorMessage } from "./error-message";
import { MerchantEditRecovery } from "./merchant-edit-save";
import { useSettingsEditSave } from "./settings-edit-save";
import type { CatalogCopy } from "@/i18n/catalog";
import { StateMessage } from "./state-message";

type Settings = { enabled: boolean; revision: number };

export function CashOnDeliverySettingsPanel({
  storeId, settings, walletEnabled, csrf, copy, common, errors, disabled, unavailableNote,
}: {
  storeId: string;
  settings: Settings;
  walletEnabled: boolean;
  csrf: string;
  common: CatalogCopy["common"];
  copy: PaymentsCopy["cod"];
  errors: Record<string, string>;
  disabled: boolean;
  unavailableNote?: string;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(settings);
  const [enabled, setEnabled] = useState(settings.enabled);
  const mutation = useSettingsEditSave<Settings & { id: string; storeId: string }>({
    endpoint: `/api/stores/${storeId}/cash-on-delivery`, storeId, csrf,
  });
  const pending = mutation.pending;
  const [error, setError] = useState<string | null>(null);
  const [showSaved, setShowSaved] = useState(false);

  const body = { enabled, expectedRevision: saved.revision };
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || pending || enabled === saved.enabled || mutation.blocked(body)) return;
    setError(null);
    setShowSaved(false);
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      setSaved(result.row);
      setEnabled(result.row.enabled);
      setShowSaved(true);
      router.refresh();
    } else if (result.kind === "error") {
      const caught = result.error;
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    }
  }

  return (
    <form className="form-card" onSubmit={save}>
      <h2>{copy.title}</h2>
      <p className="muted">{unavailableNote ?? copy.description}</p>
      <label className="check-field">
        <input type="checkbox" checked={enabled} disabled={disabled || pending || Boolean(mutation.recovery)}
          onChange={(event) => {
            setEnabled(event.target.checked);
            setShowSaved(false);
            setError(null);
          }} />
        <span>{copy.enabled}</span>
      </label>
      {!unavailableNote && !enabled && !walletEnabled ? <p className="form-notice">{copy.noMethods}</p> : null}
      {!disabled ? (
        <button type="submit" className="button" disabled={pending || saved.enabled === enabled || mutation.blocked(body)}>{mutation.label(common, copy.save)}</button>
      ) : null}
      <MerchantEditRecovery copy={common.editRecovery} recovery={mutation.recovery} blocked={mutation.blocked(body)} />
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {showSaved ? <StateMessage kind="success">{copy.saved}</StateMessage> : null}
    </form>
  );
}
