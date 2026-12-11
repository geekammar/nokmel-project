"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { getJson, postJson } from "./api";
import { CheckField, FieldGroup, SelectField, TextAreaField, TextField } from "./form-fields";
import { FounderStepUp, FounderStepUpNotice } from "./founder-step-up";
import { useDiscoverySubmit, useOperationKey } from "./founder-discovery-submit";
import { optionalDate, optionalInteger, optionalText } from "./merchant-discovery-view";

type ProfileValue = {
  id: string;
  displayName: string;
  businessName: string | null;
  market: string | null;
  country: string | null;
  category: string | null;
  segment: string | null;
  primaryChannel: string | null;
  otherChannels: string[] | null;
  weeklyOrdersMin: number | null;
  weeklyOrdersMax: number | null;
  catalogSizeMin: number | null;
  catalogSizeMax: number | null;
  variantComplexity: string | null;
  tools: string | null;
  teamSize: number | null;
  deviceContext: string | null;
  paymentWorkflow: string | null;
  shippingWorkflow: string | null;
  recruitmentSource: string | null;
  primaryProblem: string | null;
  reasonForInterest: string | null;
  evidenceContext: string | null;
  researchState: string | null;
  interviewDate: string | null;
  pilotState: string | null;
  pilotType: string | null;
  pilotStartDate: string | null;
  pilotEndDate: string | null;
  pilotReviewDate: string | null;
  followUpDate: string | null;
  nextAction: string | null;
  storeId: string | null;
  storeName: string | null;
};

type MutationResult = { profileId: string; revision: number; changed: boolean; replayed: boolean };
type StoreChoice = { id: string; name: string; lifecycleStatus: "draft" | "active" | "suspended" };
type StoreLink = { id: string; name: string };

const channels = ["telegram", "whatsapp", "instagram", "facebook", "marketplace", "web_store", "in_person", "other"] as const;

function options(map: Record<string, string>) {
  return Object.entries(map).map(([value, label]) => ({ value, label }));
}

export function MerchantProfileEditor({
  locale, csrf, copy, errors, profile, revision, archived, unlinkedStores, pickerQuery, back,
}: {
  locale: "ar" | "en";
  csrf: string;
  copy: MerchantDiscoveryCopy;
  errors: IdentityCopy["errors"];
  profile: ProfileValue;
  revision: number;
  archived: boolean;
  unlinkedStores: StoreChoice[];
  pickerQuery: string;
  back: string | null;
}) {
  const [currentRevision, setCurrentRevision] = useState(revision);
  const revisionForWrite = Math.max(currentRevision, revision);
  const [isArchived, setIsArchived] = useState(archived);
  const [linked, setLinked] = useState<StoreLink | null>(
    profile.storeId && profile.storeName
      ? { id: profile.storeId, name: profile.storeName }
      : null,
  );
  const [formError, setFormError] = useState<string | null>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const associateTrigger = useRef<HTMLButtonElement>(null);
  const lifecycleTrigger = useRef<HTMLButtonElement>(null);
  const editKey = useOperationKey();
  const linkKey = useOperationKey();
  const unlinkKey = useOperationKey();
  const archiveKey = useOperationKey();

  async function refresh(): Promise<boolean> {
    try {
      const result = await getJson<{ profile: ProfileValue & { revision: number; archived: boolean } }>(
        `/api/admin/merchants/${profile.id}`,
        { timeoutMs: 10_000 },
      );
      setCurrentRevision(result.profile.revision);
      setIsArchived(result.profile.archived);
      setLinked(result.profile.storeId && result.profile.storeName
        ? { id: result.profile.storeId, name: result.profile.storeName }
        : null);
      return true;
    } catch {
      return false;
    }
  }

  const edit = useDiscoverySubmit<MutationResult>({
    errors,
    trigger: editTrigger,
    after: () => refresh(),
    success: () => copy.profile.editSuccess,
    conflict: refresh,
    conflictMessage: copy.profile.conflict,
    refreshFailedMessage: copy.profile.conflictRefreshFailed,
    networkMessage: errors.network,
  });
  const associate = useDiscoverySubmit<MutationResult>({
    errors,
    trigger: associateTrigger,
    after: () => refresh(),
    success: () => (linked ? copy.profile.unlinkSuccess : copy.profile.linkSuccess),
    conflict: refresh,
    conflictMessage: copy.profile.conflict,
    refreshFailedMessage: copy.profile.conflictRefreshFailed,
    networkMessage: errors.network,
  });
  const lifecycle = useDiscoverySubmit<MutationResult>({
    errors,
    trigger: lifecycleTrigger,
    after: () => refresh(),
    success: () => (isArchived ? copy.profile.restoreSuccess : copy.profile.archiveSuccess),
    conflict: refresh,
    conflictMessage: copy.profile.conflict,
    refreshFailedMessage: copy.profile.conflictRefreshFailed,
    networkMessage: errors.network,
  });

  function numberField(form: FormData, name: string): number | undefined | null {
    const value = optionalInteger(form, name);
    if (Number.isNaN(value)) return null;
    return value;
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const displayName = optionalText(form, "displayName");
    if (!displayName) {
      setFormError(copy.directory.requiredName);
      return;
    }
    const weeklyMin = numberField(form, "weeklyOrdersMin");
    const weeklyMax = numberField(form, "weeklyOrdersMax");
    const catalogMin = numberField(form, "catalogSizeMin");
    const catalogMax = numberField(form, "catalogSizeMax");
    const teamSize = numberField(form, "teamSize");
    if ([weeklyMin, weeklyMax, catalogMin, catalogMax, teamSize].includes(null)) {
      setFormError(errors.invalid_input);
      return;
    }
    if (weeklyMin !== undefined && weeklyMax !== undefined && weeklyMin !== null && weeklyMax !== null && weeklyMin > weeklyMax) {
      setFormError(errors.invalid_input);
      return;
    }
    if (catalogMin !== undefined && catalogMax !== undefined && catalogMin !== null && catalogMax !== null && catalogMin > catalogMax) {
      setFormError(errors.invalid_input);
      return;
    }
    const otherChannels = form.getAll("otherChannels").filter((value): value is string => typeof value === "string");
    const fields: Record<string, unknown> = {
      displayName,
      businessName: optionalText(form, "businessName"),
      market: optionalText(form, "market"),
      country: optionalText(form, "country"),
      category: optionalText(form, "category"),
      segment: optionalText(form, "segment"),
      primaryChannel: optionalText(form, "primaryChannel"),
      otherChannels: otherChannels.length > 0 ? otherChannels : undefined,
      weeklyOrdersMin: weeklyMin ?? undefined,
      weeklyOrdersMax: weeklyMax ?? undefined,
      catalogSizeMin: catalogMin ?? undefined,
      catalogSizeMax: catalogMax ?? undefined,
      variantComplexity: optionalText(form, "variantComplexity"),
      tools: optionalText(form, "tools"),
      teamSize: teamSize ?? undefined,
      deviceContext: optionalText(form, "deviceContext"),
      paymentWorkflow: optionalText(form, "paymentWorkflow"),
      shippingWorkflow: optionalText(form, "shippingWorkflow"),
      recruitmentSource: optionalText(form, "recruitmentSource"),
      primaryProblem: optionalText(form, "primaryProblem"),
      reasonForInterest: optionalText(form, "reasonForInterest"),
      evidenceContext: optionalText(form, "evidenceContext"),
      researchState: optionalText(form, "researchState"),
      interviewDate: optionalDate(form, "interviewDate"),
      pilotState: optionalText(form, "pilotState"),
      pilotType: optionalText(form, "pilotType"),
      pilotStartDate: optionalDate(form, "pilotStartDate"),
      pilotEndDate: optionalDate(form, "pilotEndDate"),
      pilotReviewDate: optionalDate(form, "pilotReviewDate"),
      followUpDate: optionalDate(form, "followUpDate"),
      nextAction: optionalText(form, "nextAction"),
    };
    const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    if (Object.keys(cleaned).length === 0) {
      setFormError(errors.invalid_input);
      return;
    }
    await edit.run(async () => {
      const operationKey = editKey.keyFor({ revision: revisionForWrite, fields: cleaned });
      return postJson<MutationResult>(`/api/admin/merchants/${profile.id}`, {
        command: "edit", expectedRevision: revisionForWrite, operationKey, fields: cleaned,
      }, { csrf });
    });
  }

  async function submitLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const storeId = optionalText(form, "storeId");
    if (!storeId) {
      setFormError(copy.profile.linkNone);
      return;
    }
    const store = unlinkedStores.find((item) => item.id === storeId) ?? null;
    const result = await associate.run(async () => {
      const operationKey = linkKey.keyFor({ command: "link", storeId, revision: revisionForWrite });
      return postJson<MutationResult>(`/api/admin/merchants/${profile.id}`, {
        command: "link", expectedRevision: revisionForWrite, operationKey, storeId,
      }, { csrf });
    });
    if (result && store) setLinked(store);
  }

  async function submitUnlink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await associate.run(async () => {
      const operationKey = unlinkKey.keyFor({ command: "unlink", revision: revisionForWrite });
      return postJson<MutationResult>(`/api/admin/merchants/${profile.id}`, {
        command: "unlink", expectedRevision: revisionForWrite, operationKey,
      }, { csrf });
    });
    if (result) setLinked(null);
  }

  async function submitLifecycle(event: FormEvent<HTMLFormElement>, command: "archive" | "restore") {
    event.preventDefault();
    const result = await lifecycle.run(async () => {
      const operationKey = archiveKey.keyFor({ command, revision: revisionForWrite });
      return postJson<MutationResult>(`/api/admin/merchants/${profile.id}`, {
        command, expectedRevision: revisionForWrite, operationKey,
      }, { csrf });
    });
    if (result) setIsArchived(command === "archive");
  }

  const disabled = isArchived || edit.blocked || associate.blocked || lifecycle.blocked;
  const backQuery = back ? `&back=${encodeURIComponent(back)}` : "";

  function statusBlock() {
    if (edit.error) return <div className="form-error" role="alert" tabIndex={-1}>{edit.error}</div>;
    if (edit.notice) return <div className="console-notice" role="status" tabIndex={-1}>{edit.notice}</div>;
    return null;
  }

  return (
    <div className="merchant-stack">
      {statusBlock()}

      <section className="panel" aria-labelledby="merchant-edit-title">
        <div className="section-heading-inline">
          <div>
            <h2 id="merchant-edit-title">{copy.profile.editTitle}</h2>
            <p className="muted">{copy.profile.editDescription}</p>
          </div>
          <span className="badge badge-tone-neutral">
            {copy.common.revision} <span className="numeric" dir="ltr">{revisionForWrite}</span>
          </span>
        </div>
        {isArchived ? <p className="form-notice">{copy.profile.editArchived}</p> : null}
        <form className="merchant-form" onSubmit={submitEdit}>
          <fieldset disabled={disabled}>
            <FieldGroup title={copy.directory.identityFields}>
              <TextField name="displayName" label={copy.fields.displayName} required maxLength={160} defaultValue={profile.displayName} dir="auto" />
              <TextField name="businessName" label={copy.fields.businessName} maxLength={160} defaultValue={profile.businessName ?? ""} dir="auto" />
              <TextField name="market" label={copy.fields.market} maxLength={80} defaultValue={profile.market ?? ""} dir="auto" />
              <TextField name="country" label={copy.fields.country} maxLength={2} defaultValue={profile.country ?? ""} dir="ltr" />
              <TextField name="category" label={copy.fields.category} maxLength={100} defaultValue={profile.category ?? ""} dir="auto" />
              <SelectField name="segment" label={copy.fields.segment} includeEmpty={copy.common.optional} defaultValue={profile.segment ?? ""} options={options(copy.status.segment)} />
              <SelectField name="primaryChannel" label={copy.fields.primaryChannel} includeEmpty={copy.common.optional} defaultValue={profile.primaryChannel ?? ""} options={options(copy.status.channel)} />
            </FieldGroup>
            <fieldset className="merchant-checkbox-fieldset">
              <legend>{copy.fields.otherChannels}</legend>
              <div className="merchant-checkbox-grid">
                {channels.map((channel) => (
                  <label key={channel}>
                    <input type="checkbox" name="otherChannels" value={channel} defaultChecked={profile.otherChannels?.includes(channel)} />
                    <span>{copy.status.channel[channel]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <FieldGroup title={copy.directory.operationsFields}>
              <TextField name="weeklyOrdersMin" label={copy.fields.weeklyOrdersMin} type="number" defaultValue={profile.weeklyOrdersMin !== null ? String(profile.weeklyOrdersMin) : ""} />
              <TextField name="weeklyOrdersMax" label={copy.fields.weeklyOrdersMax} type="number" defaultValue={profile.weeklyOrdersMax !== null ? String(profile.weeklyOrdersMax) : ""} />
              <TextField name="catalogSizeMin" label={copy.fields.catalogSizeMin} type="number" defaultValue={profile.catalogSizeMin !== null ? String(profile.catalogSizeMin) : ""} />
              <TextField name="catalogSizeMax" label={copy.fields.catalogSizeMax} type="number" defaultValue={profile.catalogSizeMax !== null ? String(profile.catalogSizeMax) : ""} />
              <SelectField name="variantComplexity" label={copy.fields.variantComplexity} includeEmpty={copy.common.optional} defaultValue={profile.variantComplexity ?? ""} options={options(copy.status.complexity)} />
              <TextField name="tools" label={copy.fields.tools} maxLength={500} defaultValue={profile.tools ?? ""} dir="auto" />
              <TextField name="teamSize" label={copy.fields.teamSize} type="number" defaultValue={profile.teamSize !== null ? String(profile.teamSize) : ""} />
              <SelectField name="deviceContext" label={copy.fields.deviceContext} includeEmpty={copy.common.optional} defaultValue={profile.deviceContext ?? ""} options={options(copy.status.device)} />
              <TextField name="paymentWorkflow" label={copy.fields.paymentWorkflow} maxLength={500} defaultValue={profile.paymentWorkflow ?? ""} dir="auto" />
              <TextField name="shippingWorkflow" label={copy.fields.shippingWorkflow} maxLength={500} defaultValue={profile.shippingWorkflow ?? ""} dir="auto" />
            </FieldGroup>
            <FieldGroup title={copy.directory.researchFields}>
              <SelectField name="researchState" label={copy.fields.researchState} includeEmpty={copy.common.optional} defaultValue={profile.researchState ?? ""} options={options(copy.status.research)} />
              <TextField name="interviewDate" label={copy.fields.interviewDate} type="date" defaultValue={profile.interviewDate ?? ""} />
              <TextField name="recruitmentSource" label={copy.fields.recruitmentSource} maxLength={160} defaultValue={profile.recruitmentSource ?? ""} dir="auto" />
              <TextAreaField name="primaryProblem" label={copy.fields.primaryProblem} maxLength={1000} defaultValue={profile.primaryProblem ?? ""} dir="auto" />
              <TextAreaField name="reasonForInterest" label={copy.fields.reasonForInterest} maxLength={1000} defaultValue={profile.reasonForInterest ?? ""} dir="auto" />
              <TextAreaField name="evidenceContext" label={copy.fields.evidenceContext} maxLength={1000} defaultValue={profile.evidenceContext ?? ""} dir="auto" />
              <p className="form-note">{copy.profile.researchStateNote} {copy.profile.evidenceContextNote}</p>
            </FieldGroup>
            <FieldGroup title={copy.directory.pilotFields}>
              <SelectField name="pilotState" label={copy.fields.pilotState} includeEmpty={copy.common.optional} defaultValue={profile.pilotState ?? ""} options={options(copy.status.pilot)} />
              <SelectField name="pilotType" label={copy.fields.pilotType} includeEmpty={copy.common.optional} defaultValue={profile.pilotType ?? ""} options={options(copy.status.pilotType)} />
              <TextField name="pilotStartDate" label={copy.fields.pilotStartDate} type="date" defaultValue={profile.pilotStartDate ?? ""} />
              <TextField name="pilotEndDate" label={copy.fields.pilotEndDate} type="date" defaultValue={profile.pilotEndDate ?? ""} />
              <TextField name="pilotReviewDate" label={copy.fields.pilotReviewDate} type="date" defaultValue={profile.pilotReviewDate ?? ""} />
              <TextField name="followUpDate" label={copy.fields.followUpDate} type="date" defaultValue={profile.followUpDate ?? ""} />
              <TextField name="nextAction" label={copy.fields.nextAction} maxLength={500} defaultValue={profile.nextAction ?? ""} dir="auto" />
              <p className="form-note">{copy.profile.pilotSeparate} {copy.profile.nextActionNote}</p>
            </FieldGroup>
          </fieldset>
          {formError ? <p className="form-error" role="alert">{formError}</p> : null}
                    <div className="actions">
            <button ref={editTrigger} className="button" type="submit" disabled={disabled || edit.pending} aria-busy={edit.pending || undefined}>
              {edit.pending ? copy.common.saving : copy.profile.editSubmit}
            </button>
            <span className="form-note">{copy.profile.revisionHint}</span>
          </div>
        </form>
{edit.stepUp.required ? (
            <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={edit.stepUp.verified} onCancel={edit.stepUp.cancelled} />
          ) : null}
          {edit.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={edit.stepUp.notice} /> : null}
      </section>

      <section className="panel" aria-labelledby="merchant-store-title">
        <h2 id="merchant-store-title">{copy.profile.storeTitle}</h2>
        <p className="muted">{copy.profile.storeDescription}</p>
        {associate.error ? <p className="form-error" role="alert">{associate.error}</p> : null}
        {associate.notice ? <p className="form-success" role="status">{associate.notice}</p> : null}
        {linked ? (
          <div className="merchant-store-linked">
            <dl className="console-facts">
              <div>
                <dt>{copy.profile.storeTitle}</dt>
                <dd><Link className="text-link" href={`/${locale}/admin/stores/${linked.id}`}>{linked.name}</Link></dd>
              </div>
            </dl>
            <form onSubmit={submitUnlink}>
              <CheckField name="confirm" label={copy.profile.unlinkConfirm} required />
              <div className="actions">
                <Link className="button button-secondary" href={`/${locale}/admin/stores/${linked.id}`}>{copy.profile.openStore}</Link>
                <button
                  ref={associateTrigger}
                  className="button button-secondary"
                  type="submit"
                  disabled={associate.pending || associate.blocked || isArchived}
                  aria-busy={associate.pending || undefined}
                >
                  {associate.pending ? copy.profile.unlinking : copy.profile.unlinkAction}
                </button>
              </div>
            </form>
            {associate.stepUp.required ? (
              <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={associate.stepUp.verified} onCancel={associate.stepUp.cancelled} />
            ) : null}
            {associate.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={associate.stepUp.notice} /> : null}
          </div>
        ) : (
          <div className="merchant-store-link">
            <p className="form-note">{copy.profile.noStore}</p>
            <form method="get" action={`/${locale}/admin/merchants/${profile.id}`} className="merchant-inline-form">
              <input type="hidden" name="tab" value="overview" />
              {back ? <input type="hidden" name="back" value={back} /> : null}
              <TextField name="storeQ" label={copy.profile.linkPickerSearch} defaultValue={pickerQuery} />
              <button className="button button-secondary" type="submit">{copy.common.apply}</button>
            </form>
            {unlinkedStores.length === 0 ? (
              <p className="form-note">{copy.profile.linkPickerEmpty}</p>
            ) : (
              <>
              <form className="merchant-inline-form" onSubmit={submitLink}>
                <SelectField
                  name="storeId"
                  label={copy.profile.linkPicker}
                  required
                  includeEmpty={copy.profile.linkPicker}
                  options={unlinkedStores.map((store) => ({ value: store.id, label: `${store.name} — ${copy.status.lifecycle[store.lifecycleStatus]}` }))}
                />
                <CheckField name="confirm" label={copy.profile.linkConfirm} required />
                {formError ? <p className="form-error" role="alert">{formError}</p> : null}
                                <button ref={associateTrigger} className="button" type="submit" disabled={associate.pending || associate.blocked || isArchived} aria-busy={associate.pending || undefined}>
                  {associate.pending ? copy.profile.linking : copy.profile.linkSubmit}
                </button>
              </form>
{associate.stepUp.required ? (
                  <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={associate.stepUp.verified} onCancel={associate.stepUp.cancelled} />
                ) : null}
                {associate.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={associate.stepUp.notice} /> : null}
              </>
            )}
          </div>
        )}
        {linked ? null : <p className="form-note">{copy.profile.linkPickerHint}</p>}
      </section>

      <section className="panel" aria-labelledby="merchant-archive-title">
        <h2 id="merchant-archive-title">{copy.profile.archiveTitle}</h2>
        <p className="muted">{copy.profile.archiveDescription}</p>
        {isArchived ? <p className="form-notice">{copy.profile.archivedNotice}</p> : null}
        {lifecycle.error ? <p className="form-error" role="alert">{lifecycle.error}</p> : null}
        {lifecycle.notice ? <p className="form-success" role="status">{lifecycle.notice}</p> : null}
        <form onSubmit={(event) => submitLifecycle(event, isArchived ? "restore" : "archive")}>
          <CheckField
            name="confirm"
            label={isArchived ? copy.profile.restoreConfirm : copy.profile.archiveConfirm}
            required
          />
          <div className="actions">
            <button
              ref={lifecycleTrigger}
              className={isArchived ? "button" : "button button-secondary"}
              type="submit"
              disabled={lifecycle.pending || lifecycle.blocked}
              aria-busy={lifecycle.pending || undefined}
            >
              {lifecycle.pending
                ? (isArchived ? copy.profile.restoring : copy.profile.archiving)
                : (isArchived ? copy.profile.restoreSubmit : copy.profile.archiveSubmit)}
            </button>
          </div>
        </form>
        {lifecycle.stepUp.required ? (
          <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={lifecycle.stepUp.verified} onCancel={lifecycle.stepUp.cancelled} />
        ) : null}
        {lifecycle.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={lifecycle.stepUp.notice} /> : null}
        <p className="form-note">
          <Link className="text-link" href={`/${locale}/admin/merchants/${profile.id}?tab=journey${backQuery}`}>
            {copy.profile.tabs.journey}
          </Link>
          {" · "}
          <Link className="text-link" href={`/${locale}/admin/merchants/${profile.id}?tab=notes${backQuery}`}>
            {copy.profile.tabs.notes}
          </Link>
        </p>
      </section>
    </div>
  );
}
