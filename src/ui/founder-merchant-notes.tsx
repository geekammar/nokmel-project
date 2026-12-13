"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { postJson } from "./api";
import { CheckField, SelectField, TextAreaField, TextField } from "./form-fields";
import { FounderStepUp, FounderStepUpNotice } from "./founder-step-up";
import { useDiscoveryRecordTarget, useDiscoverySubmit, useOperationKey } from "./founder-discovery-submit";
import { FounderDateTime } from "./founder-date-time";
import { instantFromUtcInput, utcInputValue, localized, optionalInteger, optionalText } from "./merchant-discovery-view";
import { EvidenceScopeNotice, useEvidenceScope, type EvidenceScope } from "./founder-evidence-scope";

export type NoteItem = {
  id: string;
  storeId: string | null;
  kind: string;
  body: string;
  source: string;
  reference: string | null;
  hypotheses: string[] | null;
  durationMinutes: number | null;
  taskContext: string | null;
  occurredAt: string;
  createdAt: string;
  supersedesId: string | null;
  retractionReason: string | null;
  effective: boolean;
};

const noteKinds = ["interview", "friction", "feature_request", "support", "positive_value", "stop_reason", "general", "follow_up"] as const;
const hypotheses = ["H1", "H2", "H3", "H4", "H5", "H6", "H7", "H8", "H9", "H10", "H11", "H12"] as const;

function options(map: Record<string, string>) {
  return Object.entries(map).map(([value, label]) => ({ value, label }));
}

function kindOptions(copy: MerchantDiscoveryCopy) {
  return noteKinds.map((kind) => ({ value: kind, label: copy.status.noteKind[kind] }));
}

export function MerchantNotes({
  locale, csrf, copy, errors, profileId, notes, storeLabels, archived, scope: initialScope,
}: {
  locale: "ar" | "en";
  csrf: string;
  copy: MerchantDiscoveryCopy;
  errors: IdentityCopy["errors"];
  profileId: string;
  notes: NoteItem[];
  storeLabels: Record<string, string>;
  archived: boolean;
  scope: EvidenceScope;
}) {
  const createKey = useOperationKey();
  const actionKey = useOperationKey();
  const scope = useEvidenceScope(profileId, initialScope);
  const [createFormError, setCreateFormError] = useState<string | null>(null);
  const [actionFormError, setActionFormError] = useState<string | null>(null);
  const addForm = useRef<HTMLFormElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const createAlert = useRef<HTMLParagraphElement>(null);
  const actionAlert = useRef<HTMLParagraphElement>(null);
  const activeRecord = useDiscoveryRecordTarget();
  const lastAction = useRef<"correct" | "retract">("correct");

  const create = useDiscoverySubmit<{ evidenceId: string }>({
    errors,
    trigger: createTrigger,
    success: () => copy.notes.success,
    resetOperation: createKey.reset,
    onSuccess: () => {
      addForm.current?.reset();
    },
    conflict: scope.refresh,
    conflictMessage: copy.profile.conflict,
    refreshFailedMessage: copy.states.staleBody,
    networkMessage: errors.network,
  });
  const action = useDiscoverySubmit<{ evidenceId: string; supersedesId: string | null }>({
    errors,
    trigger: activeRecord.trigger,
    resetOperation: actionKey.reset,
    success: () => lastAction.current === "retract" ? copy.notes.retractSuccess : copy.notes.correctSuccess,
    conflict: async () => false,
    conflictMessage: copy.states.staleBody,
    refreshFailedMessage: copy.states.staleBody,
    networkMessage: errors.network,
  });

  useEffect(() => {
    if (createFormError || (create.focusToken && create.error)) createAlert.current?.focus();
  }, [createFormError, create.focusToken, create.error]);
  useEffect(() => {
    if (actionFormError || (action.focusToken && action.error)) actionAlert.current?.focus();
  }, [actionFormError, action.focusToken, action.error]);

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scope.eligible || scope.changed) return;
    setCreateFormError(null);
    const form = new FormData(event.currentTarget);
    const body = optionalText(form, "body");
    const occurredAt = instantFromUtcInput(form, "occurredAt");
    const source = optionalText(form, "source");
    if (!body || !occurredAt || !source) {
      setCreateFormError(errors.invalid_input);
      return;
    }
    const duration = optionalInteger(form, "durationMinutes");
    if (Number.isNaN(duration)) {
      setCreateFormError(errors.invalid_input);
      return;
    }
    const selectedKind = optionalText(form, "kind") ?? "general";
    const fields: Record<string, unknown> = {
      kind: selectedKind,
      body,
      source,
      occurredAt,
      durationMinutes: duration,
      taskContext: optionalText(form, "taskContext"),
      reference: optionalText(form, "reference"),
      hypotheses: form.getAll("hypotheses").filter((value): value is string => typeof value === "string"),
    };
    const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    await create.run(async () => {
      const operationKey = createKey.keyFor({ expectedStoreId: scope.expectedStoreId, fields: cleaned });
      return postJson<{ evidenceId: string }>(`/api/admin/merchants/${profileId}/notes`, {
        command: "create", operationKey, expectedStoreId: scope.expectedStoreId, fields: cleaned,
      }, { csrf });
    });
  }

  async function submitCorrection(event: FormEvent<HTMLFormElement>, note: NoteItem) {
    event.preventDefault();
    if (action.pending || action.blocked) return;
    action.resetStatus();
    activeRecord.select(event, note.id, "correct");
    setActionFormError(null);
    const form = new FormData(event.currentTarget);
    const body = optionalText(form, "correctBody");
    const occurredAt = instantFromUtcInput(form, "correctOccurredAt", note.occurredAt);
    const source = optionalText(form, "correctSource");
    if (!body || !occurredAt || !source || !form.has("confirm")) {
      setActionFormError(errors.invalid_input);
      return;
    }
    const duration = optionalInteger(form, "correctDuration");
    if (Number.isNaN(duration)) {
      setActionFormError(errors.invalid_input);
      return;
    }
    lastAction.current = "correct";
    const taskContext = optionalText(form, "correctTaskContext") ?? null;
    const reference = optionalText(form, "correctReference") ?? null;
    const selectedHypotheses = form.getAll("correctHypotheses").map(String);
    const hypothesesChanged = selectedHypotheses.length !== (note.hypotheses?.length ?? 0)
      || selectedHypotheses.some((item) => !note.hypotheses?.includes(item));
    const fields: Record<string, unknown> = {
      body,
      occurredAt: occurredAt === note.occurredAt ? undefined : occurredAt,
      source,
      durationMinutes: form.has("correctDuration") && (duration ?? null) !== note.durationMinutes ? duration ?? null : undefined,
      taskContext: taskContext !== note.taskContext ? taskContext : undefined,
      reference: reference !== note.reference ? reference : undefined,
      hypotheses: hypothesesChanged ? (selectedHypotheses.length ? selectedHypotheses : null) : undefined,
    };
    const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    await action.run(async () => {
      const operationKey = actionKey.keyFor({ command: "correct", noteId: note.id, fields: cleaned });
      return postJson<{ evidenceId: string; supersedesId: string }>(`/api/admin/merchants/${profileId}/notes`, {
        command: "correct", operationKey, supersedesId: note.id, fields: cleaned,
      }, { csrf });
    });
  }

  async function submitRetraction(event: FormEvent<HTMLFormElement>, noteId: string) {
    event.preventDefault();
    if (action.pending || action.blocked) return;
    action.resetStatus();
    activeRecord.select(event, noteId, "retract");
    setActionFormError(null);
    const form = new FormData(event.currentTarget);
    const reason = optionalText(form, "reason");
    if (!reason || !form.has("confirm")) {
      setActionFormError(errors.invalid_input);
      return;
    }
    lastAction.current = "retract";
    await action.run(async () => {
      const operationKey = actionKey.keyFor({ command: "retract", noteId, reason });
      return postJson<{ evidenceId: string; supersedesId: string }>(`/api/admin/merchants/${profileId}/notes`, {
        command: "retract", operationKey, supersedesId: noteId, retractionReason: reason,
      }, { csrf });
    });
  }

  return (
    <div className="merchant-stack">
      <section className="panel" aria-labelledby="merchant-notes-list-title">
        <h2 id="merchant-notes-list-title">{copy.notes.listTitle}</h2>
        <p className="muted">{copy.notes.listDescription}</p>
        {action.notice && !notes.some(({ id }) => id === activeRecord.target?.id)
          ? <p className="form-success" role="status">{action.notice}</p> : null}
        {notes.length === 0 ? <p className="muted">{copy.notes.empty}</p> : (
          <ul className="merchant-evidence-list">
            {notes.map((note) => {
              const retracted = note.retractionReason !== null;
              const state = retracted ? copy.common.retracted : note.effective ? copy.common.effective : copy.common.superseded;
              return (
                <li key={note.id} className="merchant-evidence-item">
                  {activeRecord.target?.id === note.id ? <>
                    {actionFormError || action.error ? (
                      <p ref={actionAlert} className="form-error" role="alert" tabIndex={-1}>{actionFormError ?? action.error}</p>
                    ) : null}
                    {action.notice ? <p className="form-success" role="status">{action.notice}</p> : null}
                    {action.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={action.stepUp.notice} /> : null}
                  </> : null}
                  <div className="merchant-evidence-head">
                    <h3>{localized(copy.status.noteKind, note.kind) ?? note.kind}</h3>
                    <div className="merchant-badges">
                      <span className={`badge ${note.effective ? "badge-tone-success" : "badge-tone-neutral"}`}>{state}</span>
                      <span className="badge badge-tone-neutral">{localized(copy.status.source, note.source) ?? note.source}</span>
                      {note.storeId ? (
                        <span className="badge badge-tone-info">
                          {copy.notes.storeAtTime}: <bdi dir="auto">{storeLabels[note.storeId] ?? copy.common.unknown}</bdi>
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <p className="merchant-research-text" dir="auto">{note.body}</p>
                  <dl className="merchant-evidence-meta">
                    <div><dt>{copy.fields.occurredAt}</dt><dd><FounderDateTime locale={locale} value={note.occurredAt} /></dd></div>
                    <div><dt>{copy.fields.createdAt}</dt><dd><FounderDateTime locale={locale} value={note.createdAt} /></dd></div>
                    {note.durationMinutes !== null ? (
                      <div><dt>{copy.fields.durationMinutes}</dt><dd>{note.durationMinutes} {copy.common.minutes}</dd></div>
                    ) : (note.kind === "interview" || note.kind === "support") ? (
                      <div><dt>{copy.fields.durationMinutes}</dt><dd>{copy.common.notRecorded}</dd></div>
                    ) : null}
                    {note.taskContext ? <div><dt>{copy.fields.taskContext}</dt><dd dir="auto">{note.taskContext}</dd></div> : null}
                    {note.reference ? <div><dt>{copy.fields.reference}</dt><dd dir="auto">{note.reference}</dd></div> : null}
                    {note.hypotheses && note.hypotheses.length > 0 ? (
                      <div><dt>{copy.fields.hypotheses}</dt><dd>{note.hypotheses.join(" · ")}</dd></div>
                    ) : null}
                    {retracted ? <div><dt>{copy.fields.retractionReason}</dt><dd dir="auto">{note.retractionReason}</dd></div> : null}
                  </dl>
                  {note.effective && !retracted && note.kind !== "pilot_history" ? (
                    <div className="merchant-evidence-actions">
                      <details className="merchant-evidence-detail">
                        <summary>{copy.notes.correctTitle}</summary>
                        <form className="merchant-form" noValidate onSubmit={(event) => submitCorrection(event, note)}>
                          <fieldset disabled={action.pending || action.blocked}>
                            <TextAreaField name="correctBody" label={copy.notes.body} required maxLength={2000} rows={4} defaultValue={note.body} dir="auto" />
                            <div className="merchant-field-grid">
                              <SelectField
                                name="correctSource"
                                label={copy.fields.source}
                                required
                                defaultValue={note.source}
                                options={options({ founder_observed: copy.status.source.founder_observed, merchant_reported: copy.status.source.merchant_reported, manual_record: copy.status.source.manual_record })}
                              />
                              <TextField name="correctOccurredAt" label={copy.fields.occurredAt} type="datetime-local" required defaultValue={utcInputValue(note.occurredAt)} />
                              {note.kind === "interview" || note.kind === "support" ? (
                                <TextField name="correctDuration" label={copy.fields.durationMinutes} type="number" defaultValue={note.durationMinutes !== null ? String(note.durationMinutes) : ""} hint={copy.notes.durationHint} />
                              ) : null}
                              <TextField name="correctTaskContext" label={copy.fields.taskContext} maxLength={500} defaultValue={note.taskContext ?? ""} dir="auto" />
                              <TextField name="correctReference" label={copy.fields.reference} maxLength={240} defaultValue={note.reference ?? ""} dir="ltr" />
                            </div>
                            <fieldset className="merchant-checkbox-fieldset">
                              <legend>{copy.fields.hypotheses}</legend>
                              <div className="merchant-checkbox-grid">
                                {hypotheses.map((id) => (
                                  <CheckField key={id} name="correctHypotheses" label={id} value={id} defaultChecked={note.hypotheses?.includes(id)} />
                                ))}
                              </div>
                            </fieldset>
                          </fieldset>
                          <CheckField name="confirm" label={copy.profile.correctConfirm} required />
                          <button className="button button-small" type="submit" disabled={!action.ready || action.pending || action.blocked}>
                            {action.pending ? copy.common.saving : copy.notes.correctSubmit}
                          </button>
                        </form>
                          {action.stepUp.required && activeRecord.matches(note.id, "correct") ? (
                            <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={action.stepUp.verified} onCancel={action.stepUp.cancelled} />
                          ) : null}
                      </details>
                      <details className="merchant-evidence-detail">
                        <summary>{copy.notes.retractTitle}</summary>
                        <form className="merchant-form" noValidate onSubmit={(event) => submitRetraction(event, note.id)}>
                          <fieldset disabled={action.pending || action.blocked}>
                            <TextAreaField name="reason" label={copy.fields.retractionReason} required maxLength={500} rows={2} dir="auto" hint={copy.notes.retractReasonHint} />
                            <CheckField name="confirm" label={copy.profile.retractConfirm} required />
                          </fieldset>
                          <button className="button button-secondary button-small" type="submit" disabled={!action.ready || action.pending || action.blocked}>
                            {copy.notes.retractSubmit}
                          </button>
                        </form>
                          {action.stepUp.required && activeRecord.matches(note.id, "retract") ? (
                            <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={action.stepUp.verified} onCancel={action.stepUp.cancelled} />
                          ) : null}
                      </details>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {action.blocked ? (
          <button className="button button-secondary" type="button" onClick={() => window.location.reload()}>
            {copy.common.reload}
          </button>
        ) : null}
      </section>
      <section className="panel" aria-labelledby="merchant-notes-add-title">
        <h2 id="merchant-notes-add-title">{copy.notes.addTitle}</h2>
        <p className="muted">{copy.notes.addBody}</p>
        {archived ? <p className="form-notice">{copy.profile.archivedNotice}</p> : null}
        {createFormError || create.error ? (
          <p ref={createAlert} className="form-error" role="alert" tabIndex={-1}>{createFormError ?? create.error}</p>
        ) : null}
        {create.blocked ? (
          <div className="actions">
            <button type="button" className="button button-secondary" onClick={create.retryRefresh}>{copy.common.retry}</button>
            <button className="button button-secondary" type="button" onClick={() => window.location.reload()}>
              {copy.common.reload}
            </button>
          </div>
        ) : null}
        {create.stepUp.required ? (
          <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={create.stepUp.verified} onCancel={create.stepUp.cancelled} />
        ) : null}
        {create.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={create.stepUp.notice} /> : null}
        <details className="merchant-composer" data-merchant-composer="notes">
          <summary>{copy.notes.addTitle}</summary>
          <form ref={addForm} className="merchant-form" noValidate onSubmit={submitCreate}>
          <EvidenceScopeNotice copy={copy} scope={scope} />
          <fieldset disabled={!create.ready || create.pending || !scope.eligible || create.blocked}>
            <div className="merchant-field-grid">
              <SelectField
                name="kind"
                label={copy.notes.kind}
                hint={copy.notes.kindHint}
                required
                options={kindOptions(copy)}
                defaultValue="general"
              />
              <SelectField
                name="source"
                label={copy.fields.source}
                required
                options={options({ founder_observed: copy.status.source.founder_observed, merchant_reported: copy.status.source.merchant_reported, manual_record: copy.status.source.manual_record })}
              />
              <TextField name="occurredAt" label={copy.fields.occurredAt} type="datetime-local" required hint={copy.common.utc} />
              <TextField name="durationMinutes" label={copy.notes.duration} type="number" hint={copy.notes.durationHint} />
              <TextField name="taskContext" label={copy.fields.taskContext} maxLength={500} dir="auto" />
              <TextField name="reference" label={copy.fields.reference} maxLength={240} dir="ltr" hint={copy.notes.referenceHint} />
            </div>
            <TextAreaField name="body" label={copy.notes.body} required maxLength={2000} rows={4} dir="auto" hint={copy.notes.bodyHint} />
            <fieldset className="merchant-checkbox-fieldset">
              <legend>{copy.notes.hypotheses}</legend>
              <div className="merchant-checkbox-grid">
                {hypotheses.map((hypothesis) => (
                  <label key={hypothesis}>
                    <input type="checkbox" name="hypotheses" value={hypothesis} />
                    <span>{hypothesis}</span>
                  </label>
                ))}
              </div>
              <p className="form-note">{copy.notes.hypothesesHint}</p>
            </fieldset>
          </fieldset>
          {create.notice ? <p className="form-success" role="status">{create.notice}</p> : null}
          <div className="actions">
            <button ref={createTrigger} className="button" type="submit" disabled={!create.ready || !scope.eligible || scope.changed || create.pending || create.blocked} aria-busy={create.pending || undefined}>
              {create.pending ? copy.notes.submitting : copy.notes.submit}
            </button>
          </div>
        </form>
        </details>
        <p className="form-note">{copy.notes.pilotHistoryReadOnly} {copy.notes.inertTextNote}</p>
      </section>

    </div>
  );
}
