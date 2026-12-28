"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";
import type { IdentityCopy } from "@/i18n/identity";

type InvitationResponse = {
  invitation: { id: string; email: string; status: string };
  inviteUrl: string | null;
  verificationCode: string | null;
};

type Ttl = keyof IdentityCopy["labels"]["ttl"];

export function InvitationForm({
  storeId,
  locale,
  csrf,
  copy,
  common,
  labels,
  errors,
  pendingInvitations,
  canReplaceWithLink = false,
}: {
  storeId: string;
  locale: "ar" | "en";
  csrf: string;
  copy: IdentityCopy["admin"];
  common: IdentityCopy["common"];
  labels: IdentityCopy["labels"];
  errors: IdentityCopy["errors"];
  canReplaceWithLink?: boolean;
  pendingInvitations: { id: string; email: string; role: "owner" | "member" | "viewer"; hasRecipientCode: boolean }[];
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"owner" | "member">("owner");
  const [ttlHours, setTtlHours] = useState<Ttl>("48");
  const [action, setAction] = useState("");
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<{ link: string | null; code: string | null; email: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const stepUp = useFounderStepUp(trigger);
  const [mode, invitationId] = action.split(":");
  const preparing = mode === "prepare";
  const linkOnly = mode === "link";
  const replacing = mode === "replace" || linkOnly;
  const selectedInvitation = pendingInvitations.find(({ id }) => id === invitationId);
  const linkLabel = locale === "ar" ? "استبدال الدعوة برابط فقط" : "Replace with a link-only invitation";
  const noRecipient = locale === "ar" ? "رابط دون بريد محدد" : "Link without a fixed email";
  const submitLabel = linkOnly ? linkLabel : preparing ? copy.prepareRecipient : replacing ? copy.reissue : copy.sendInvite;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (action && !selectedInvitation)) return;
    setPending(true);
    setError(null);
    setNotice(null);
    setCredentials(null);
    setCopied(null);
    stepUp.reset();
    try {
      const result = await postJson<InvitationResponse>(
        `/api/admin/stores/${storeId}/invitations`,
        preparing
          ? { prepareRecipientFor: invitationId, operationKey, locale }
          : {
            ...(replacing ? { previousInvitationId: invitationId, ...(linkOnly ? { linkOnly: true } : {}) } : { email, role }),
            ttlHours: Number(ttlHours), operationKey, locale,
          },
        { csrf },
      );
      setOperationKey(crypto.randomUUID());
      setAction("");
      router.refresh();
      if (result.inviteUrl || result.verificationCode) {
        setCredentials({ link: result.inviteUrl, code: result.verificationCode, email: result.invitation.email });
      } else {
        setNotice(copy.replayed);
      }
    } catch (caught) {
      if (stepUp.handleError(caught)) return;
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
    }
  }

  async function copyLink() {
    if (!credentials?.link) return;
    try {
      await navigator.clipboard.writeText(credentials.link);
      setCopied(common.copied);
    } catch {
      setCopied(common.copyFailed);
    }
  }

  return (
    <div className="admin-stack">
      <form className="form-card" method="post" onSubmit={submit} noValidate>
        <h2>{copy.inviteTitle}</h2>
        {pendingInvitations.length > 0 || action ? (
          <div className="field">
            <label htmlFor="invite-action">{copy.inviteAction}</label>
            <select
              id="invite-action"
              disabled={pending}
              value={action}
              onChange={(event) => {
                setAction(event.target.value);
                setOperationKey(crypto.randomUUID());
                setCredentials(null);
                setNotice(null);
                setError(null);
                stepUp.reset();
              }}
            >
              <option value="">{copy.sendInvite}</option>
              {pendingInvitations.map(({ id, email, role, hasRecipientCode }) => (
                <optgroup key={id} label={`${email || noRecipient} (${labels.role[role]})`}>
                  {email && <option value={`replace:${id}`}>{copy.reissue}</option>}
                  {canReplaceWithLink && role === "owner" && <option value={`link:${id}`}>{linkLabel}</option>}
                  {email && !hasRecipientCode ? <option value={`prepare:${id}`}>{copy.prepareRecipient}</option> : null}
                </optgroup>
              ))}
            </select>
            {selectedInvitation ? (
              <p className="form-note invitation-recipient">
                <bdi>{selectedInvitation.email || noRecipient}</bdi> · {labels.role[selectedInvitation.role]}
              </p>
            ) : null}
            {replacing ? <p className="form-note">{copy.reissueWarning}</p> : null}
            {preparing ? <p className="form-note">{copy.prepareRecipientHelp}</p> : null}
          </div>
        ) : null}
        {!action ? <div className="field">
          <label htmlFor="invite-email">{copy.inviteEmail}</label>
          <input
            id="invite-email"
            name="email"
            type="email"
            autoComplete="off"
            inputMode="email"
            maxLength={254}
            required
            disabled={pending}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div> : null}
        {!preparing ? <div className="field-row">
          {!action ? <div className="field">
            <label htmlFor="invite-role">{copy.inviteRole}</label>
            <select
              id="invite-role"
              name="role"
              disabled={pending}
              value={role}
              onChange={(event) => setRole(event.target.value as "owner" | "member")}
            >
              <option value="owner">{labels.role.owner}</option>
              <option value="member">{labels.role.member}</option>
            </select>
          </div> : null}
          <div className="field">
            <label htmlFor="invite-ttl">{copy.inviteTtl}</label>
            <select
              id="invite-ttl"
              name="ttlHours"
              disabled={pending}
              value={ttlHours}
              onChange={(event) => setTtlHours(event.target.value as Ttl)}
            >
              <option value="24">{labels.ttl["24"]}</option>
              <option value="48">{labels.ttl["48"]}</option>
              <option value="72">{labels.ttl["72"]}</option>
              <option value="168">{labels.ttl["168"]}</option>
            </select>
          </div>
        </div> : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {notice ? <p className="form-notice" role="status">{notice}</p> : null}
        <button ref={trigger} className="button" type="submit" disabled={pending || Boolean(action && !selectedInvitation)}>
          {pending ? copy.sending : submitLabel}
        </button>
        {credentials ? (
          <div className="link-panel">
            {credentials.link ? (
              <>
                <div className="field">
                  <label htmlFor="invite-link">{copy.linkTitle}</label>
                  <input id="invite-link" dir="ltr" readOnly value={credentials.link} onFocus={(event) => event.target.select()} />
                </div>
                <p className="form-note">{credentials.code ? copy.linkWarning : (locale === "ar" ? "شارك الرابط مع التاجر بشكل خاص؛ يُستخدم مرة واحدة." : "Share this single-use link privately.")}</p>
                <button className="button button-secondary" type="button" onClick={copyLink}>
                  {common.copy}
                </button>
                {copied ? <span className="inline-status" role="status">{copied}</span> : null}
              </>
            ) : null}
            {credentials.code && <><div className="field">
              <label htmlFor="invite-code">{copy.verificationCode}</label>
              <input id="invite-code" dir="ltr" readOnly value={credentials.code} onFocus={(event) => event.target.select()} />
            </div>
            <p className="form-note invitation-recipient">{copy.verificationHelp} <bdi>{credentials.email}</bdi></p></>}
          </div>
        ) : null}
      </form>
      {stepUp.required ? (
        <FounderStepUp locale={locale} errors={errors} csrf={csrf}
          onVerified={stepUp.verified} onCancel={stepUp.cancelled} />
      ) : null}
      {stepUp.notice ? <FounderStepUpNotice locale={locale} notice={stepUp.notice} /> : null}
    </div>
  );
}
