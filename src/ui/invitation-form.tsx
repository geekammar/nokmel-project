"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import type { IdentityCopy } from "@/i18n/identity";

type InvitationResponse = {
  invitation: { id: string; email: string; status: string };
  inviteUrl?: string;
  replayed?: boolean;
};

export function InvitationForm({
  storeId,
  locale,
  csrf,
  copy,
  common,
  labels,
  errors,
  initialEmail = "",
  initialRole = "owner",
  notice,
}: {
  storeId: string;
  locale: "ar" | "en";
  csrf: string;
  copy: IdentityCopy["admin"];
  common: IdentityCopy["common"];
  labels: IdentityCopy["labels"];
  errors: IdentityCopy["errors"];
  initialEmail?: string;
  initialRole?: "owner" | "member";
  notice?: string;
}) {
  const router = useRouter();
  const [email, setEmail] = useState(initialEmail);
  const [role, setRole] = useState<"owner" | "member">(initialRole);
  const [ttlHours, setTtlHours] = useState<"24" | "72" | "168">("72");
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(notice ?? null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);

  useEffect(() => {
    if (inviteUrl) linkRef.current?.focus();
  }, [inviteUrl]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError(null);
    setNoticeText(null);
    setInviteUrl(null);
    setCopied(null);
    try {
      const result = await postJson<InvitationResponse>(
        `/api/admin/stores/${storeId}/invitations`,
        { email, role, ttlHours: Number(ttlHours), operationKey, locale },
        { csrf },
      );
      setOperationKey(crypto.randomUUID());
      router.refresh();
      if (result.inviteUrl) {
        setInviteUrl(result.inviteUrl);
      } else {
        setNoticeText(copy.replayed);
      }
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  async function copyLink() {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(common.copied);
    } catch {
      setCopied(common.copyFailed);
    }
  }

  return (
    <form className="form-card" onSubmit={submit} noValidate>
      <h2>{copy.inviteTitle}</h2>
      {noticeText ? <p className="form-notice" role="status">{noticeText}</p> : null}
      <div className="field">
        <label htmlFor="invite-email">{copy.inviteEmail}</label>
        <input
          id="invite-email"
          name="email"
          type="email"
          autoComplete="off"
          inputMode="email"
          maxLength={254}
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="invite-role">{copy.inviteRole}</label>
          <select
            id="invite-role"
            name="role"
            value={role}
            onChange={(event) => setRole(event.target.value as "owner" | "member")}
          >
            <option value="owner">{labels.role.owner}</option>
            <option value="member">{labels.role.member}</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="invite-ttl">{copy.inviteTtl}</label>
          <select
            id="invite-ttl"
            name="ttlHours"
            value={ttlHours}
            onChange={(event) => setTtlHours(event.target.value as "24" | "72" | "168")}
          >
            <option value="24">{labels.ttl["24"]}</option>
            <option value="72">{labels.ttl["72"]}</option>
            <option value="168">{labels.ttl["168"]}</option>
          </select>
        </div>
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <button className="button" type="submit" disabled={pending}>
        {pending ? copy.sending : copy.sendInvite}
      </button>
      {inviteUrl ? (
        <div className="link-panel">
          <h3>{copy.linkTitle}</h3>
          <div className="field">
            <label htmlFor="invite-link">{copy.linkTitle}</label>
            <input
              id="invite-link"
              ref={linkRef}
              readOnly
              value={inviteUrl}
              onFocus={(event) => event.target.select()}
            />
          </div>
          <p className="form-note">{copy.linkWarning}</p>
          <button className="button button-secondary" type="button" onClick={copyLink}>
            {common.copy}
          </button>
          {copied ? <span className="inline-status" role="status">{copied}</span> : null}
        </div>
      ) : null}
    </form>
  );
}
