"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import type { IdentityCopy } from "@/i18n/identity";

type CreatedStoreResponse = {
  store: { id: string; name: string; status: string };
  replayed: boolean;
};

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
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await postJson<CreatedStoreResponse>(
        "/api/admin/stores",
        { name, operationKey },
        { csrf },
      );
      setName("");
      setOperationKey(crypto.randomUUID());
      setSuccess(copy.created);
      router.push(
        `/${locale}/admin/stores/${result.store.id}?created=1#invite-form`,
      );
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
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
      <button className="button" type="submit" disabled={pending}>
        {pending ? copy.creating : copy.create}
      </button>
    </form>
  );
}
