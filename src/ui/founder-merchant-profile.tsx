"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { getJson, postJson } from "./api";
import { CheckField, FieldGroup, SelectField, TextAreaField, TextField } from "./form-fields";
import { FounderStepUp, FounderStepUpNotice } from "./founder-step-up";
import { useDiscoverySubmit, useOperationKey } from "./founder-discovery-submit";
import { DiscoveryPickerField, DiscoveryPickerNavigation, useDiscoveryPicker, type PickerPage } from "./founder-discovery-picker";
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
type ProfileSnapshot = ProfileValue & { revision: number; archivedAt: string | null };
type EditableField = Exclude<keyof ProfileValue, "id" | "storeId" | "storeName">;
type ProfilePatch = Partial<Pick<ProfileValue, EditableField>>;

const channels = ["telegram", "whatsapp", "instagram", "facebook", "marketplace", "web_store", "in_person", "other"] as const;

function options(map: Record<string, string>) {
  return Object.entries(map).map(([value, label]) => ({ value, label }));
}

function sameField(left: unknown, right: unknown) {
  return JSON.stringify(Array.isArray(left) ? [...left].sort() : left)
    === JSON.stringify(Array.isArray(right) ? [...right].sort() : right);
}

export function MerchantProfileEditor({
  locale, csrf, copy, errors, profile: initialProfile, unlinkedStores, pickerQuery, back, pickerUnavailable = false,
}: {
  locale: "ar" | "en";
  csrf: string;
  copy: MerchantDiscoveryCopy;
  errors: IdentityCopy["errors"];
  profile: ProfileSnapshot;
  unlinkedStores: PickerPage<StoreChoice>;
  pickerQuery: string;
  back: string | null;
  /** True when the server could not read the initial picker page. */
  pickerUnavailable?: boolean;
}) {
  const [current, setCurrent] = useState(initialProfile);
  const [editor, setEditor] = useState({ base: current, draft: initialProfile, version: 0 });
  const [overlap, setOverlap] = useState<EditableField[]>([]);
  const [confirmationVersion, setConfirmationVersion] = useState(0);
  const submittedPatch = useRef<ProfilePatch>({});
  const profile = editor.draft;
  const revisionForWrite = current.revision;
  const isArchived = current.archivedAt !== null;
  const linked: StoreLink | null = current.storeId
    ? { id: current.storeId, name: current.storeName ?? copy.common.unknown }
    : null;
  const [formError, setFormError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [storeQuery, setStoreQuery] = useState(pickerQuery);
  const storePicker = useDiscoveryPicker(unlinkedStores, "/api/admin/merchants/unlinked-stores", "", undefined, pickerUnavailable);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const editAlert = useRef<HTMLParagraphElement>(null);
  const editFormAlert = useRef<HTMLParagraphElement>(null);
  const associateTrigger = useRef<HTMLButtonElement>(null);
  const lifecycleTrigger = useRef<HTMLButtonElement>(null);
  const editKey = useOperationKey();
  const linkKey = useOperationKey();
  const unlinkKey = useOperationKey();
  const archiveKey = useOperationKey();

  async function refresh(editMode?: "saved" | "conflict"): Promise<boolean> {
    try {
      const { profile: latest } = await getJson<{ profile: ProfileSnapshot }>(
        `/api/admin/merchants/${profile.id}`,
        { timeoutMs: 10_000 },
      );
      setCurrent(latest);
      setConfirmationVersion((value) => value + 1);
      if (editMode) {
        const draft = { ...latest };
        const conflicts: EditableField[] = [];
        if (editMode === "conflict") {
          for (const field of Object.keys(submittedPatch.current) as EditableField[]) {
            const value = submittedPatch.current[field];
            if (!sameField(latest[field], value) && !sameField(latest[field], editor.base[field])) conflicts.push(field);
            Object.assign(draft, { [field]: value });
          }
        }
        setOverlap(conflicts);
        setEditor((previous) => ({ base: latest, draft, version: previous.version + 1 }));
      }
      return true;
    } catch {
      return false;
    }
  }

  const edit = useDiscoverySubmit<MutationResult>({
    errors,
    trigger: editTrigger,
    after: () => refresh("saved"),
    resetOperation: editKey.reset,
    success: () => copy.profile.editSuccess,
    conflict: () => refresh("conflict"),
    conflictMessage: copy.profile.conflict,
    refreshFailedMessage: copy.profile.conflictRefreshFailed,
    postWriteRefreshFailedMessage: copy.profile.savedRefreshFailed,
    networkMessage: errors.network,
  });
  const associate = useDiscoverySubmit<MutationResult>({
    errors,
    trigger: associateTrigger,
    after: () => refresh(),
    success: () => (linked ? copy.profile.unlinkSuccess : copy.profile.linkSuccess),
    resetOperation: () => { linkKey.reset(); unlinkKey.reset(); },
    conflict: () => refresh(),
    conflictMessage: copy.profile.conflict,
    refreshFailedMessage: copy.profile.conflictRefreshFailed,
    postWriteRefreshFailedMessage: copy.profile.savedRefreshFailed,
    networkMessage: errors.network,
  });
  const lifecycle = useDiscoverySubmit<MutationResult>({
    errors,
    trigger: lifecycleTrigger,
    after: () => refresh(),
    success: () => (isArchived ? copy.profile.restoreSuccess : copy.profile.archiveSuccess),
    resetOperation: archiveKey.reset,
    conflict: () => refresh(),
    conflictMessage: copy.profile.conflict,
    refreshFailedMessage: copy.profile.conflictRefreshFailed,
    postWriteRefreshFailedMessage: copy.profile.savedRefreshFailed,
    networkMessage: errors.network,
  });
  useEffect(() => {
    if (edit.focusToken && edit.error) editAlert.current?.focus();
  }, [edit.focusToken, edit.error]);
  useEffect(() => {
    if (formError) editFormAlert.current?.focus();
  }, [formError]);

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const displayName = optionalText(form, "displayName");
    if (!displayName) {
      setFormError(copy.directory.requiredName);
      return;
    }
    const weeklyMin = optionalInteger(form, "weeklyOrdersMin");
    const weeklyMax = optionalInteger(form, "weeklyOrdersMax");
    const catalogMin = optionalInteger(form, "catalogSizeMin");
    const catalogMax = optionalInteger(form, "catalogSizeMax");
    const teamSize = optionalInteger(form, "teamSize");
    if ([weeklyMin, weeklyMax, catalogMin, catalogMax, teamSize].some(Number.isNaN)) {
      setFormError(errors.invalid_input);
      return;
    }
    const otherChannels = form.getAll("otherChannels").filter((value): value is string => typeof value === "string");
    const fields: ProfilePatch = {
      displayName,
      businessName: optionalText(form, "businessName"),
      market: optionalText(form, "market"),
      country: optionalText(form, "country")?.toUpperCase(),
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
    const cleaned = Object.fromEntries((Object.keys(fields) as EditableField[]).flatMap((field) => {
      const value = fields[field] ?? null;
      const before = editor.base[field];
      // Old rows may use an empty list for the same unchecked UI state.
      if (field === "otherChannels" && value === null && Array.isArray(before) && before.length === 0) return [];
      return sameField(value, before) ? [] : [[field, value]];
    })) as ProfilePatch;
    if (Object.keys(cleaned).length === 0) {
      setFormError(errors.invalid_input);
      return;
    }
    if (overlap.length && !form.has("acceptConflict")) {
      setFormError(copy.profile.sameFieldConflict);
      return;
    }
    const expectedRevision = editor.base.revision;
    await edit.run(async () => {
      submittedPatch.current = cleaned;
      const operationKey = editKey.keyFor({ revision: expectedRevision, fields: cleaned });
      return postJson<MutationResult>(`/api/admin/merchants/${profile.id}`, {
        command: "edit", expectedRevision, operationKey, fields: cleaned,
      }, { csrf });
    });
  }

  async function submitLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLinkError(null);
    const form = new FormData(event.currentTarget);
    const storeId = optionalText(form, "storeId");
    if (!storeId) {
      setLinkError(copy.profile.linkNone);
      return;
    }
    await associate.run(async () => {
      const operationKey = linkKey.keyFor({ command: "link", storeId, revision: revisionForWrite });
      return postJson<MutationResult>(`/api/admin/merchants/${profile.id}`, {
        command: "link", expectedRevision: revisionForWrite, operationKey, storeId,
      }, { csrf });
    });
  }

  async function searchStores(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = optionalText(new FormData(event.currentTarget), "storeQ") ?? "";
    if (await storePicker.load(query ? { q: query } : {})) setStoreQuery(query);
  }

  async function submitUnlink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await associate.run(async () => {
      const operationKey = unlinkKey.keyFor({ command: "unlink", revision: revisionForWrite });
      return postJson<MutationResult>(`/api/admin/merchants/${profile.id}`, {
        command: "unlink", expectedRevision: revisionForWrite, operationKey,
      }, { csrf });
    });
  }

  async function submitLifecycle(event: FormEvent<HTMLFormElement>, command: "archive" | "restore") {
    event.preventDefault();
    await lifecycle.run(async () => {
      const operationKey = archiveKey.keyFor({ command, revision: revisionForWrite });
      return postJson<MutationResult>(`/api/admin/merchants/${profile.id}`, {
        command, expectedRevision: revisionForWrite, operationKey,
      }, { csrf });
    });
  }

  const blocked = edit.blocked || associate.blocked || lifecycle.blocked;
  const busy = edit.pending || associate.pending || lifecycle.pending;
  const disabled = !edit.ready || isArchived || blocked || busy;
  const backQuery = back ? `&back=${encodeURIComponent(back)}` : "";

  function refreshButton(submit: typeof edit) {
    return submit.blocked ? (
      <button type="button" className="button button-secondary" disabled={busy} onClick={submit.retryRefresh}>
        {copy.common.retry}
      </button>
    ) : null;
  }

  return (
    <div className="merchant-stack">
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
        {edit.notice ? <p className="form-success" role="status">{edit.notice}</p> : null}
        {edit.error ? <p ref={editAlert} className="form-error" role="alert" tabIndex={-1}>{edit.error}</p> : null}
        {formError ? <p ref={editFormAlert} className="form-error" role="alert" tabIndex={-1}>{formError}</p> : null}
        {refreshButton(edit)}
        {isArchived ? <p className="form-notice">{copy.profile.editArchived}</p> : null}
        <details className="merchant-field-group merchant-edit-disclosure">
          <summary>
            <span>{copy.profile.editDisclosure}</span>
            <span className="merchant-edit-disclosure-hint">{copy.profile.editDisclosureHint}</span>
          </summary>
          <form className="merchant-form" noValidate onSubmit={submitEdit}>
          <fieldset key={editor.version} disabled={disabled}>
            <FieldGroup title={copy.directory.identityFields}>
              <TextField name="displayName" label={copy.fields.displayName} required maxLength={160} defaultValue={profile.displayName} dir="auto" />
              <TextField name="businessName" label={copy.fields.businessName} maxLength={160} defaultValue={profile.businessName ?? ""} dir="auto" />
              <TextField name="market" label={copy.fields.market} maxLength={80} defaultValue={profile.market ?? ""} dir="auto" />
              <TextField name="country" label={copy.fields.country} maxLength={2} defaultValue={profile.country ?? ""} dir="ltr" />
              <TextField name="category" label={copy.fields.category} maxLength={100} defaultValue={profile.category ?? ""} dir="auto" />
              <SelectField name="segment" label={copy.fields.segment} includeEmpty={copy.common.optional} defaultValue={profile.segment ?? ""} options={options(copy.status.segment)} />
              <SelectField name="primaryChannel" label={copy.fields.primaryChannel} includeEmpty={copy.common.optional} defaultValue={profile.primaryChannel ?? ""} options={options(copy.status.channel)} />
              <fieldset className="merchant-checkbox-fieldset merchant-grid-wide">
                <legend>{copy.fields.otherChannels}</legend>
                <div className="merchant-checkbox-grid">
                  {channels.map((channel) => (
                    <CheckField key={channel} name="otherChannels" value={channel} label={copy.status.channel[channel]}
                      defaultChecked={profile.otherChannels?.includes(channel)} />
                  ))}
                </div>
              </fieldset>
            </FieldGroup>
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
              <SelectField name="researchState" label={copy.fields.researchState} defaultValue={profile.researchState ?? ""} options={options(copy.status.research)} />
              <TextField name="interviewDate" label={copy.fields.interviewDate} type="date" defaultValue={profile.interviewDate ?? ""} />
              <TextField name="recruitmentSource" label={copy.fields.recruitmentSource} maxLength={160} defaultValue={profile.recruitmentSource ?? ""} dir="auto" />
              <TextAreaField name="primaryProblem" label={copy.fields.primaryProblem} maxLength={1000} defaultValue={profile.primaryProblem ?? ""} dir="auto" />
              <TextAreaField name="reasonForInterest" label={copy.fields.reasonForInterest} maxLength={1000} defaultValue={profile.reasonForInterest ?? ""} dir="auto" />
              <TextAreaField name="evidenceContext" label={copy.fields.evidenceContext} maxLength={1000} defaultValue={profile.evidenceContext ?? ""} dir="auto" />
              <p className="form-note">{copy.profile.researchStateNote} {copy.profile.evidenceContextNote}</p>
            </FieldGroup>
            {overlap.length ? (
              <div className="form-notice" role="alert">
                <p>{copy.profile.sameFieldConflict}</p>
                <ul>{overlap.map((field) => (
                  <li key={field}>{copy.fields[field]}: <bdi>{Array.isArray(editor.base[field])
                    ? editor.base[field].join(", ") : editor.base[field] ?? copy.common.unknown}</bdi></li>
                ))}</ul>
                <CheckField name="acceptConflict" label={copy.profile.acceptConflict} required />
              </div>
            ) : null}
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
          <div className="actions">
            <button ref={editTrigger} className="button" type="submit" disabled={disabled || edit.pending} aria-busy={edit.pending || undefined}>
              {edit.pending ? copy.common.saving : copy.profile.editSubmit}
            </button>
            <span className="form-note">{copy.profile.revisionHint}</span>
          </div>
        </form>
        </details>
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
        {refreshButton(associate)}
        {linked ? (
          <div className="merchant-store-linked">
            <dl className="console-facts">
              <div>
                <dt>{copy.profile.storeTitle}</dt>
                <dd><Link className="text-link" href={`/${locale}/admin/stores/${linked.id}`}>{linked.name}</Link> <bdi>· {linked.id.slice(0, 8)}</bdi></dd>
              </div>
            </dl>
            <form onSubmit={submitUnlink}>
              <CheckField key={confirmationVersion} name="confirm" label={copy.profile.unlinkConfirm} required />
              <div className="actions">
                <Link className="button button-secondary" href={`/${locale}/admin/stores/${linked.id}`}>{copy.profile.openStore}</Link>
                <button
                  ref={associateTrigger}
                  className="button button-secondary"
                  type="submit"
                  disabled={!associate.ready || busy || blocked}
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
            <form method="get" action={`/${locale}/admin/merchants/${profile.id}`} className="merchant-inline-form" onSubmit={searchStores}>
              <input type="hidden" name="tab" value="overview" />
              {back ? <input type="hidden" name="back" value={back} /> : null}
              <TextField name="storeQ" label={copy.profile.linkPickerSearch} defaultValue={pickerQuery} maxLength={100} />
              <button className="button button-secondary" type="submit" disabled={!storePicker.ready || storePicker.pending}>{copy.common.apply}</button>
            </form>
            {storePicker.unavailable ? (
              <p className="form-notice" role="status">{copy.profile.linkPickerUnavailable}</p>
            ) : null}
            {storePicker.pending ? (
              <p className="form-note" role="status">{copy.common.loading}</p>
            ) : null}
            {!storePicker.unavailable && !storePicker.error && !storePicker.pending && storePicker.page.items.length === 0 ? (
              <p className="form-note">{copy.profile.linkPickerEmpty}</p>
            ) : null}
            <DiscoveryPickerNavigation copy={copy} picker={storePicker} query={storeQuery ? { q: storeQuery } : {}} />
            {!storePicker.unavailable ? (
              <fieldset disabled={disabled || storePicker.pending}>
              <form className="merchant-inline-form" onSubmit={submitLink}>
                <DiscoveryPickerField
                  name="storeId"
                  label={copy.profile.linkPicker}
                  placeholder={copy.profile.linkPicker}
                  onSelect={() => setConfirmationVersion((value) => value + 1)}
                  options={storePicker.page.items.map((store) => ({ value: store.id, label: `${store.name} — ${copy.status.lifecycle[store.lifecycleStatus]} · ${store.id.slice(0, 8)}` }))}
                />
                <CheckField key={confirmationVersion} name="confirm" label={copy.profile.linkConfirm} required />
                {linkError ? <p className="form-error" role="alert">{linkError}</p> : null}
                                <button ref={associateTrigger} className="button" type="submit" disabled={disabled} aria-busy={associate.pending || undefined}>
                  {associate.pending ? copy.profile.linking : copy.profile.linkSubmit}
                </button>
              </form>
              </fieldset>
            ) : null}
{associate.stepUp.required ? (
                  <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={associate.stepUp.verified} onCancel={associate.stepUp.cancelled} />
                ) : null}
                {associate.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={associate.stepUp.notice} /> : null}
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
        {refreshButton(lifecycle)}
        <form onSubmit={(event) => submitLifecycle(event, isArchived ? "restore" : "archive")}>
          <CheckField
            key={confirmationVersion}
            name="confirm"
            label={isArchived ? copy.profile.restoreConfirm : copy.profile.archiveConfirm}
            required
          />
          <div className="actions">
            <button
              ref={lifecycleTrigger}
              className={isArchived ? "button" : "button button-secondary"}
              type="submit"
              disabled={!lifecycle.ready || busy || blocked}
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
