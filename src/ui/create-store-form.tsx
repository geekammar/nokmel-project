"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";
import type { IdentityCopy } from "@/i18n/identity";

export function CreateStoreForm({
  locale,
  csrf,
  copy,
  errors,
}: {
  locale: "ar" | "en";
  csrf: string;
  copy: IdentityCopy["admin"];
  errors: IdentityCopy["errors"];
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const stepUp = useFounderStepUp(trigger);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setSuccess(null);
    stepUp.reset();
    try {
      await postJson("/api/admin/stores", { name, operationKey }, { csrf });
      setName("");
      setOperationKey(crypto.randomUUID());
      setSuccess(copy.created);
      router.refresh();
    } catch (caught) {
      if (stepUp.handleError(caught)) return;
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="admin-stack">
      <form className="form-card" onSubmit={submit} noValidate>
        <h2>{copy.createTitle}</h2>
        <div className="field">
          <label htmlFor="store-name">{copy.storeName}</label>
          <input
            id="store-name"
            name="name"
            maxLength={80}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {success ? <p className="form-success" role="status">{success}</p> : null}
        <button ref={trigger} className="button" type="submit" disabled={pending}>
          {pending ? copy.creating : copy.create}
        </button>
      </form>
      {stepUp.required ? (
        <FounderStepUp locale={locale} errors={errors} csrf={csrf}
          onVerified={stepUp.verified} onCancel={stepUp.cancelled} />
      ) : null}
      {stepUp.notice ? <FounderStepUpNotice locale={locale} notice={stepUp.notice} /> : null}
    </div>
  );
}
