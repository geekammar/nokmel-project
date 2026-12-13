"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { postJson } from "./api";
import { CheckField, SelectField, TextAreaField, TextField } from "./form-fields";
import { FounderStepUp, FounderStepUpNotice } from "./founder-step-up";
import { useDiscoveryRecordTarget, useDiscoverySubmit, useOperationKey } from "./founder-discovery-submit";
import { FounderDateTime } from "./founder-date-time";
import { instantFromUtcInput, utcInputValue, localized, optionalText } from "./merchant-discovery-view";
import { EvidenceScopeNotice, useEvidenceScope, type EvidenceScope } from "./founder-evidence-scope";

export type JourneyEvidenceItem = {
  id: string;
  storeId: string;
  journeyKey: "first_real_order" | "first_completed_real_sale" | "independent_merchant_use";
  merchantActivity: string | null;
  source: string;
  occurredAt: string;
  createdAt: string;
  supersedesId: string | null;
};

function options(map: Record<string, string>) {
  return Object.entries(map).map(([value, label]) => ({ value, label }));
}

function sourceOptions(copy: MerchantDiscoveryCopy) {
  return options({
    founder_observed: copy.status.source.founder_observed,
    merchant_reported: copy.status.source.merchant_reported,
    manual_record: copy.status.source.manual_record,
  });
}

export function MerchantJourneyEvidence({
  locale, csrf, copy, errors, profileId, items, storeLabels, scope: initialScope, archived,
}: {
  locale: "ar" | "en";
  csrf: string;
  copy: MerchantDiscoveryCopy;
  errors: IdentityCopy["errors"];
  profileId: string;
  items: JourneyEvidenceItem[];
  storeLabels: Record<string, string>;
  scope: EvidenceScope;
  archived: boolean;
}) {
  const createKey = useOperationKey();
  const actionKey = useOperationKey();
  const scope = useEvidenceScope(profileId, initialScope, true);
  const formRef = useRef<HTMLFormElement>(null);
  const [journeyKey, setJourneyKey] = useState<string>("first_real_order");
  const [formError, setFormError] = useState<string | null>(null);
  const [actionFormError, setActionFormError] = useState<string | null>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const createAlert = useRef<HTMLParagraphElement>(null);
  const actionAlert = useRef<HTMLParagraphElement>(null);
  const activeRecord = useDiscoveryRecordTarget();
  const lastAction = useRef<"correct" | "retract">("correct");

  const create = useDiscoverySubmit<{ evidenceId: string }>({
    errors,
    trigger: createTrigger,
    success: () => copy.journey.recordSuccess,
    resetOperation: createKey.reset,
    onSuccess: () => { formRef.current?.reset(); setJourneyKey("first_real_order"); },
    conflict: scope.refresh,
    conflictMessage: copy.profile.conflict,
    refreshFailedMessage: copy.states.staleBody,
    networkMessage: errors.network,
  });
  const action = useDiscoverySubmit<{ evidenceId: string; supersedesId: string | null }>({
    errors,
    trigger: activeRecord.trigger,
    resetOperation: actionKey.reset,
    success: () => lastAction.current === "retract" ? copy.journey.retractSuccess : copy.journey.correctSuccess,
    conflict: async () => false,
    conflictMessage: copy.states.staleBody,
    refreshFailedMessage: copy.states.staleBody,
    networkMessage: errors.network,
  });

  useEffect(() => {
    if (formError || (create.focusToken && create.error)) createAlert.current?.focus();
  }, [formError, create.focusToken, create.error]);
  useEffect(() => {
    if (actionFormError || (action.focusToken && action.error)) actionAlert.current?.focus();
  }, [actionFormError, action.focusToken, action.error]);

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scope.eligible || scope.changed) return;
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const body = optionalText(form, "body");
    const source = optionalText(form, "source");
    const occurredAt = instantFromUtcInput(form, "occurredAt");
    const key = optionalText(form, "journeyKey");
    if (!body || !source || !occurredAt || !key || !form.has("realCommerce")) {
      setFormError(errors.invalid_input);
      return;
    }
    const fields: Record<string, unknown> = {
      body,
      source,
      occurredAt,
      journeyKey: key,
      realCommerce: true,
    };
    if (key === "independent_merchant_use") {
      const activity = optionalText(form, "merchantActivity");
      if (!activity || !form.has("independentlyCompleted")) {
        setFormError(errors.invalid_input);
        return;
      }
      fields.merchantActivity = activity;
      fields.independentlyCompleted = true;
    }
    await create.run(async () => {
      const operationKey = createKey.keyFor({ expectedStoreId: scope.expectedStoreId, fields });
      return postJson<{ evidenceId: string }>(`/api/admin/merchants/${profileId}/journey/evidence`, {
        command: "create", operationKey, expectedStoreId: scope.expectedStoreId, fields,
      }, { csrf });
    });
  }

  async function submitCorrection(event: FormEvent<HTMLFormElement>, item: JourneyEvidenceItem) {
    event.preventDefault();
    if (action.pending || action.blocked) return;
    action.resetStatus();
    activeRecord.select(event, item.id, "correct");
    setActionFormError(null);
    const form = new FormData(event.currentTarget);
    const body = optionalText(form, "correctBody");
    const source = optionalText(form, "correctSource");
    const occurredAt = instantFromUtcInput(form, "correctOccurredAt", item.occurredAt);
    if (!source || !occurredAt || !form.has("confirm")) {
      setActionFormError(errors.invalid_input);
      return;
    }
    lastAction.current = "correct";
    const fields: Record<string, unknown> = {
      source, ...(occurredAt === item.occurredAt ? {} : { occurredAt }), ...(body ? { body } : {}),
    };
    if (item.journeyKey === "independent_merchant_use") {
      const activity = optionalText(form, "correctMerchantActivity");
      if (!activity) {
        setActionFormError(errors.invalid_input);
        return;
      }
      fields.merchantActivity = activity;
    }
    await action.run(async () => {
      const operationKey = actionKey.keyFor({ command: "correct", itemId: item.id, fields });
      return postJson<{ evidenceId: string; supersedesId: string }>(`/api/admin/merchants/${profileId}/journey/evidence`, {
        command: "correct", operationKey, supersedesId: item.id, fields,
      }, { csrf });
    });
  }

  async function submitRetraction(event: FormEvent<HTMLFormElement>, itemId: string) {
    event.preventDefault();
    if (action.pending || action.blocked) return;
    action.resetStatus();
    activeRecord.select(event, itemId, "retract");
    setActionFormError(null);
    const form = new FormData(event.currentTarget);
    const reason = optionalText(form, "reason");
    if (!reason || !form.has("confirm")) {
      setActionFormError(errors.invalid_input);
      return;
    }
    lastAction.current = "retract";
    await action.run(async () => {
      const operationKey = actionKey.keyFor({ command: "retract", itemId, reason });
      return postJson<{ evidenceId: string; supersedesId: string }>(`/api/admin/merchants/${profileId}/journey/evidence`, {
        command: "retract", operationKey, supersedesId: itemId, retractionReason: reason,
      }, { csrf });
    });
  }

  return (
    <section className="panel" aria-labelledby="merchant-journey-evidence-title">
      <h2 id="merchant-journey-evidence-title">{copy.journey.evidenceTitle}</h2>
      <p className="muted">{copy.journey.evidenceDescription}</p>
      {archived ? <p className="form-notice">{copy.profile.archivedNotice}</p> : null}
      {formError || create.error ? (
        <p ref={createAlert} className="form-error" role="alert" tabIndex={-1}>{formError ?? create.error}</p>
      ) : null}
      {create.blocked ? (
        <button type="button" className="button button-secondary" onClick={create.retryRefresh}>{copy.common.retry}</button>
      ) : null}
      {create.stepUp.required ? (
        <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={create.stepUp.verified} onCancel={create.stepUp.cancelled} />
      ) : null}
      {create.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={create.stepUp.notice} /> : null}
      {initialScope.storeId || scope.current.storeId || scope.changed ? (
        <details className="merchant-field-group">
          <summary>{copy.journey.recordTitle}</summary>
          <form ref={formRef} className="merchant-form" noValidate onSubmit={submitCreate}>
            <p className="form-note">{copy.journey.recordBody}</p>
            <EvidenceScopeNotice copy={copy} scope={scope} />
            <fieldset disabled={!create.ready || create.pending || create.blocked || !scope.eligible}>
              <div className="merchant-field-grid">
                <SelectField
                  name="journeyKey"
                  label={copy.journey.journeyKey}
                  required
                  value={journeyKey}
                  onChange={setJourneyKey}
                  options={options(copy.status.journeyKey)}
                />
                {journeyKey === "independent_merchant_use" ? (
                  <SelectField
                    name="merchantActivity"
                    label={copy.journey.merchantActivity}
                    required
                    options={options(copy.status.activity)}
                  />
                ) : null}
                <SelectField name="source" label={copy.fields.source} required options={sourceOptions(copy)} />
                <TextField name="occurredAt" label={copy.fields.occurredAt} type="datetime-local" required hint={copy.common.utc} />
              </div>
              <TextAreaField name="body" label={copy.fields.body} required maxLength={2000} rows={3} dir="auto" hint={copy.journey.bodyHint} />
              <CheckField name="realCommerce" label={copy.journey.realCommerceConfirm} required />
              {journeyKey === "independent_merchant_use" ? (
                <CheckField name="independentlyCompleted" label={copy.journey.independentConfirm} required />
              ) : null}
            </fieldset>
            {create.notice ? <p className="form-success" role="status">{create.notice}</p> : null}
            <div className="actions">
              <button ref={createTrigger} className="button" type="submit" disabled={!create.ready || create.pending || create.blocked || !scope.eligible || scope.changed} aria-busy={create.pending || undefined}>
                {create.pending ? copy.journey.recording : copy.journey.recordSubmit}
              </button>
            </div>
          </form>
        </details>
      ) : (
        <p className="form-note">{copy.journey.recordNoStore}</p>
      )}

      {action.notice && !items.some(({ id }) => id === activeRecord.target?.id)
        ? <p className="form-success" role="status">{action.notice}</p> : null}

      {items.length === 0 ? <p className="muted">{copy.journey.evidenceEmpty}</p> : (
        <ul className="merchant-evidence-list">
          {items.map((item) => (
            <li key={item.id} className="merchant-evidence-item">
              {activeRecord.target?.id === item.id ? <>
                {actionFormError || action.error ? (
                  <p ref={actionAlert} className="form-error" role="alert" tabIndex={-1}>{actionFormError ?? action.error}</p>
                ) : null}
                {action.notice ? <p className="form-success" role="status">{action.notice}</p> : null}
                {action.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={action.stepUp.notice} /> : null}
              </> : null}
              <div className="merchant-evidence-head">
                <h3>{copy.status.journeyKey[item.journeyKey]}</h3>
                <div className="merchant-badges">
                  <span className="badge badge-tone-success">{copy.common.observed}</span>
                  <span className="badge badge-tone-neutral">{localized(copy.status.source, item.source) ?? item.source}</span>
                  <span className="badge badge-tone-info">
                    {copy.journey.storeAtTime}: <bdi dir="auto">{storeLabels[item.storeId] ?? copy.common.unknown}</bdi>
                  </span>
                </div>
              </div>
              <dl className="merchant-evidence-meta">
                <div><dt>{copy.fields.occurredAt}</dt><dd><FounderDateTime locale={locale} value={item.occurredAt} /></dd></div>
                <div><dt>{copy.fields.createdAt}</dt><dd><FounderDateTime locale={locale} value={item.createdAt} /></dd></div>
                {item.merchantActivity ? <div><dt>{copy.journey.merchantActivity}</dt><dd>{localized(copy.status.activity, item.merchantActivity) ?? item.merchantActivity}</dd></div> : null}
                {item.journeyKey === "independent_merchant_use" ? (
                  <div><dt>{copy.journey.independentlyCompleted}</dt><dd>{copy.common.yes}</dd></div>
                ) : null}
              </dl>
              <div className="merchant-evidence-actions">
                  <details className="merchant-evidence-detail">
                    <summary>{copy.journey.correctTitle}</summary>
                    <form className="merchant-form" noValidate onSubmit={(event) => submitCorrection(event, item)}>
                      <fieldset disabled={action.pending || action.blocked}>
                        <TextAreaField name="correctBody" label={copy.fields.body} maxLength={2000} rows={3} dir="auto" hint={copy.journey.correctBodyHint} />
                        <div className="merchant-field-grid">
                          <SelectField name="correctSource" label={copy.fields.source} required defaultValue={item.source} options={sourceOptions(copy)} />
                          <TextField name="correctOccurredAt" label={copy.fields.occurredAt} type="datetime-local" required defaultValue={utcInputValue(item.occurredAt)} />
                          {item.journeyKey === "independent_merchant_use" ? (
                            <SelectField
                              name="correctMerchantActivity"
                              label={copy.journey.merchantActivity}
                              required
                              defaultValue={item.merchantActivity ?? ""}
                              options={options(copy.status.activity)}
                            />
                          ) : null}
                        </div>
                      </fieldset>
                      <CheckField name="confirm" label={copy.profile.correctConfirm} required />
                      <button className="button button-small" type="submit" disabled={!action.ready || action.pending || action.blocked}>
                        {action.pending ? copy.common.saving : copy.journey.correctSubmit}
                      </button>
                    </form>
                      {action.stepUp.required && activeRecord.matches(item.id, "correct") ? (
                        <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={action.stepUp.verified} onCancel={action.stepUp.cancelled} />
                      ) : null}
                  </details>
                  <details className="merchant-evidence-detail">
                    <summary>{copy.journey.retractTitle}</summary>
                    <form className="merchant-form" noValidate onSubmit={(event) => submitRetraction(event, item.id)}>
                      <fieldset disabled={action.pending || action.blocked}>
                        <TextAreaField name="reason" label={copy.fields.retractionReason} required maxLength={500} rows={2} dir="auto" hint={copy.journey.retractReasonHint} />
                        <CheckField name="confirm" label={copy.profile.retractConfirm} required />
                      </fieldset>
                      <button className="button button-secondary button-small" type="submit" disabled={!action.ready || action.pending || action.blocked}>
                        {copy.journey.retractSubmit}
                      </button>
                    </form>
                      {action.stepUp.required && activeRecord.matches(item.id, "retract") ? (
                        <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={action.stepUp.verified} onCancel={action.stepUp.cancelled} />
                      ) : null}
                  </details>
              </div>
            </li>
          ))}
        </ul>
      )}
      {action.blocked ? (
        <button className="button button-secondary" type="button" onClick={() => window.location.reload()}>
          {copy.common.reload}
        </button>
      ) : null}
    </section>
  );
}
