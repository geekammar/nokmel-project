"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { postJson } from "./api";
import { CheckField, SelectField, TextAreaField, TextField } from "./form-fields";
import { FounderStepUp, FounderStepUpNotice } from "./founder-step-up";
import { useDiscoveryRecordTarget, useDiscoverySubmit, useOperationKey } from "./founder-discovery-submit";
import { FounderDateTime } from "./founder-date-time";
import {
  formatExactDecimal, instantFromUtcInput, utcInputValue, localized, optionalDate, optionalText,
} from "./merchant-discovery-view";
import { EvidenceScopeNotice, useEvidenceScope, type EvidenceScope } from "./founder-evidence-scope";

export type ObservationItem = {
  id: string;
  storeId: string | null;
  metric: string;
  phase: string;
  numericValue: string | null;
  unit: string | null;
  qualitativeText: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  comparisonContext: string;
  limitations: string | null;
  source: string;
  observedAt: string;
  createdAt: string;
  supersedesId: string | null;
  retractionReason: string | null;
  effective: boolean;
};

const metrics = [
  "order_entry_duration", "order_admin_duration", "lost_orders", "operational_errors",
  "tool_count", "manual_steps", "perceived_value",
] as const;
const phases = ["before", "during", "after"] as const;

const metricUnits: Record<string, "seconds" | "count" | null> = {
  order_entry_duration: "seconds",
  order_admin_duration: "seconds",
  lost_orders: "count",
  operational_errors: "count",
  tool_count: "count",
  manual_steps: "count",
  perceived_value: null,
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

function numericPattern(metric: string) {
  return metricUnits[metric] === "seconds"
    ? /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/
    : /^(?:0|[1-9]\d{0,8})$/;
}

export function MerchantValueObservations({
  locale, csrf, copy, errors, profileId, observations, storeLabels, archived, scope: initialScope,
}: {
  locale: "ar" | "en";
  csrf: string;
  copy: MerchantDiscoveryCopy;
  errors: IdentityCopy["errors"];
  profileId: string;
  observations: ObservationItem[];
  storeLabels: Record<string, string>;
  archived: boolean;
  scope: EvidenceScope;
}) {
  const createKey = useOperationKey();
  const actionKey = useOperationKey();
  const scope = useEvidenceScope(profileId, initialScope);
  const [metric, setMetric] = useState<string>("order_entry_duration");
  const formRef = useRef<HTMLFormElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const createAlert = useRef<HTMLParagraphElement>(null);
  const actionAlert = useRef<HTMLParagraphElement>(null);
  const activeRecord = useDiscoveryRecordTarget();
  const lastAction = useRef<"correct" | "retract">("correct");
  const [formError, setFormError] = useState<string | null>(null);
  const [actionFormError, setActionFormError] = useState<string | null>(null);

  const create = useDiscoverySubmit<{ evidenceId: string }>({
    errors,
    trigger: createTrigger,
    success: () => copy.value.success,
    resetOperation: createKey.reset,
    onSuccess: () => {
      formRef.current?.reset();
      setMetric("order_entry_duration");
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
    success: () => lastAction.current === "retract" ? copy.value.retractSuccess : copy.value.correctSuccess,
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
    const expectedUnit = metricUnits[metric];
    const comparisonContext = optionalText(form, "comparisonContext");
    const source = optionalText(form, "source");
    const observedAt = instantFromUtcInput(form, "observedAt");
    if (!comparisonContext || !source || !observedAt) {
      setFormError(errors.invalid_input);
      return;
    }
    const periodStart = optionalDate(form, "periodStart");
    const periodEnd = optionalDate(form, "periodEnd");
    if ((periodStart === undefined) !== (periodEnd === undefined) || periodStart === "" || periodEnd === "") {
      setFormError(errors.invalid_input);
      return;
    }
    const fields: Record<string, unknown> = {
      metric,
      phase: optionalText(form, "phase"),
      comparisonContext,
      source,
      observedAt,
      periodStart,
      periodEnd,
      limitations: optionalText(form, "limitations"),
    };
    if (expectedUnit === null) {
      const qualitative = optionalText(form, "qualitativeText");
      if (!qualitative) {
        setFormError(errors.invalid_input);
        return;
      }
      fields.qualitativeText = qualitative;
    } else {
      const numeric = optionalText(form, "numericValue");
      if (!numeric || !numericPattern(metric).test(numeric)) {
        setFormError(errors.invalid_input);
        return;
      }
      fields.numericValue = numeric;
      fields.unit = expectedUnit;
    }
    const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    await create.run(async () => {
      const operationKey = createKey.keyFor({ expectedStoreId: scope.expectedStoreId, fields: cleaned });
      return postJson<{ evidenceId: string }>(`/api/admin/merchants/${profileId}/observations`, {
        command: "create", operationKey, expectedStoreId: scope.expectedStoreId, fields: cleaned,
      }, { csrf });
    });
  }

  async function submitCorrection(event: FormEvent<HTMLFormElement>, item: ObservationItem) {
    event.preventDefault();
    if (action.pending || action.blocked) return;
    action.resetStatus();
    activeRecord.select(event, item.id, "correct");
    setActionFormError(null);
    const form = new FormData(event.currentTarget);
    const comparisonContext = optionalText(form, "correctContext");
    const source = optionalText(form, "correctSource");
    const observedAt = instantFromUtcInput(form, "correctObservedAt", item.observedAt);
    if (!comparisonContext || !source || !observedAt || !form.has("confirm")) {
      setActionFormError(errors.invalid_input);
      return;
    }
    lastAction.current = "correct";
    const limitations = optionalText(form, "correctLimitations") ?? null;
    const fields: Record<string, unknown> = {
      comparisonContext,
      source,
      observedAt: observedAt === item.observedAt ? undefined : observedAt,
      limitations: limitations !== item.limitations ? limitations : undefined,
    };
    if (item.unit === null) {
      const qualitative = optionalText(form, "correctQualitative");
      if (!qualitative) {
        setActionFormError(errors.invalid_input);
        return;
      }
      fields.qualitativeText = qualitative;
    } else {
      const numeric = optionalText(form, "correctNumeric");
      if (!numeric || !numericPattern(item.metric).test(numeric)) {
        setActionFormError(errors.invalid_input);
        return;
      }
      fields.numericValue = numeric;
    }
    const periodStart = optionalDate(form, "correctPeriodStart");
    const periodEnd = optionalDate(form, "correctPeriodEnd");
    if ((periodStart === undefined) !== (periodEnd === undefined) || periodStart === "" || periodEnd === "") {
      setActionFormError(errors.invalid_input);
      return;
    }
    if (periodStart !== (item.periodStart ?? undefined) || periodEnd !== (item.periodEnd ?? undefined)) {
      fields.periodStart = periodStart ?? null;
      fields.periodEnd = periodEnd ?? null;
    }
    const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    await action.run(async () => {
      const operationKey = actionKey.keyFor({ command: "correct", itemId: item.id, fields: cleaned });
      return postJson<{ evidenceId: string; supersedesId: string }>(`/api/admin/merchants/${profileId}/observations`, {
        command: "correct", operationKey, supersedesId: item.id, fields: cleaned,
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
      return postJson<{ evidenceId: string; supersedesId: string }>(`/api/admin/merchants/${profileId}/observations`, {
        command: "retract", operationKey, supersedesId: itemId, retractionReason: reason,
      }, { csrf });
    });
  }

  return (
    <div className="merchant-stack">
    <section className="panel" aria-labelledby="merchant-value-list-title">
      <h2 id="merchant-value-list-title">{copy.value.listTitle}</h2>
      <p className="muted">{copy.value.listDescription}</p>
      <p className="form-note">{copy.value.zeroRecorded} {copy.value.historyNote}</p>
      {action.notice && !observations.some(({ id }) => id === activeRecord.target?.id)
        ? <p className="form-success" role="status">{action.notice}</p> : null}

      {observations.length === 0 ? <p className="muted">{copy.value.empty}</p> : (
        <ul className="merchant-evidence-list">
          {observations.map((item) => {
            const retracted = item.retractionReason !== null;
            const unitLabel = item.unit ? copy.status.unit[item.unit as "seconds" | "count"] : "";
            return (
              <li key={item.id} className="merchant-evidence-item">
                {activeRecord.target?.id === item.id ? <>
                  {actionFormError || action.error ? (
                    <p ref={actionAlert} className="form-error" role="alert" tabIndex={-1}>{actionFormError ?? action.error}</p>
                  ) : null}
                  {action.notice ? <p className="form-success" role="status">{action.notice}</p> : null}
                  {action.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={action.stepUp.notice} /> : null}
                </> : null}
                <div className="merchant-evidence-head">
                  <h4>{localized(copy.status.metric, item.metric) ?? item.metric}</h4>
                  <div className="merchant-badges">
                    <span className={`badge ${item.effective ? "badge-tone-success" : "badge-tone-neutral"}`}>
                      {retracted ? copy.common.retracted : item.effective ? copy.common.effective : copy.common.superseded}
                    </span>
                    <span className="badge badge-tone-info">{localized(copy.status.phase, item.phase) ?? item.phase}</span>
                    <span className="badge badge-tone-neutral">{localized(copy.status.source, item.source) ?? item.source}</span>
                    {item.storeId ? (
                      <span className="badge badge-tone-neutral">
                        {copy.value.storeAtTime}: <bdi dir="auto">{storeLabels[item.storeId] ?? copy.common.unknown}</bdi>
                      </span>
                    ) : null}
                  </div>
                </div>
                <p className="merchant-evidence-value numeric" dir="ltr">
                  {item.numericValue !== null
                    ? `${formatExactDecimal(item.numericValue)} ${unitLabel}`
                    : item.qualitativeText ?? copy.common.unknown}
                </p>
                <dl className="merchant-evidence-meta">
                  <div><dt>{copy.fields.observedAt}</dt><dd><FounderDateTime locale={locale} value={item.observedAt} /></dd></div>
                  <div><dt>{copy.value.comparisonContext}</dt><dd dir="auto">{item.comparisonContext}</dd></div>
                  {item.periodStart && item.periodEnd ? (
                    <div><dt>{copy.value.periodStart} — {copy.value.periodEnd}</dt><dd dir="ltr">{item.periodStart} — {item.periodEnd}</dd></div>
                  ) : null}
                  {item.limitations ? <div><dt>{copy.value.limitations}</dt><dd dir="auto">{item.limitations}</dd></div> : null}
                  {retracted ? <div><dt>{copy.fields.retractionReason}</dt><dd dir="auto">{item.retractionReason}</dd></div> : null}
                </dl>
                {item.effective && !retracted ? (
                  <div className="merchant-evidence-actions">
                    <details className="merchant-evidence-detail">
                      <summary>{copy.value.correctTitle}</summary>
                      <form className="merchant-form" noValidate onSubmit={(event) => submitCorrection(event, item)}>
                        <fieldset disabled={action.pending || action.blocked}>
                          {item.unit === null ? (
                            <TextAreaField name="correctQualitative" label={copy.value.qualitative} required maxLength={1000} rows={3} defaultValue={item.qualitativeText ?? ""} dir="auto" />
                          ) : (
                            <TextField name="correctNumeric" label={copy.value.numericValue} required dir="ltr" defaultValue={item.numericValue ?? ""} />
                          )}
                          <div className="merchant-field-grid">
                            <SelectField name="correctSource" label={copy.fields.source} required defaultValue={item.source} options={sourceOptions(copy)} />
                            <TextField name="correctObservedAt" label={copy.fields.observedAt} type="datetime-local" required defaultValue={utcInputValue(item.observedAt)} />
                            <TextField name="correctPeriodStart" label={copy.value.periodStart} type="date" defaultValue={item.periodStart ?? ""} />
                            <TextField name="correctPeriodEnd" label={copy.value.periodEnd} type="date" defaultValue={item.periodEnd ?? ""} />
                          </div>
                          <TextAreaField name="correctContext" label={copy.value.comparisonContext} required maxLength={500} rows={2} defaultValue={item.comparisonContext} dir="auto" />
                          <TextAreaField name="correctLimitations" label={copy.value.limitations} maxLength={500} rows={2} defaultValue={item.limitations ?? ""} dir="auto" />
                        </fieldset>
                        <CheckField name="confirm" label={copy.profile.correctConfirm} required />
                        <button className="button button-small" type="submit" disabled={!action.ready || action.pending || action.blocked}>
                          {action.pending ? copy.common.saving : copy.value.correctSubmit}
                        </button>
                      </form>
                        {action.stepUp.required && activeRecord.matches(item.id, "correct") ? (
                          <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={action.stepUp.verified} onCancel={action.stepUp.cancelled} />
                        ) : null}
                    </details>
                    <details className="merchant-evidence-detail">
                      <summary>{copy.value.retractTitle}</summary>
                      <form className="merchant-form" noValidate onSubmit={(event) => submitRetraction(event, item.id)}>
                        <fieldset disabled={action.pending || action.blocked}>
                          <TextAreaField name="reason" label={copy.fields.retractionReason} required maxLength={500} rows={2} dir="auto" hint={copy.value.retractReasonHint} />
                          <CheckField name="confirm" label={copy.profile.retractConfirm} required />
                        </fieldset>
                        <button className="button button-secondary button-small" type="submit" disabled={!action.ready || action.pending || action.blocked}>
                          {copy.value.retractSubmit}
                        </button>
                      </form>
                        {action.stepUp.required && activeRecord.matches(item.id, "retract") ? (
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
    <section className="panel" aria-labelledby="merchant-value-add-title">
      <h2 id="merchant-value-add-title">{copy.value.addTitle}</h2>
      <p className="muted">{copy.value.addBody}</p>
      {archived ? <p className="form-notice">{copy.profile.archivedNotice}</p> : null}
      {formError || create.error ? (
        <p ref={createAlert} className="form-error" role="alert" tabIndex={-1}>{formError ?? create.error}</p>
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
        <details className="merchant-composer" data-merchant-composer="value">
          <summary>{copy.value.addTitle}</summary>
      <form ref={formRef} className="merchant-form" noValidate onSubmit={submitCreate}>
        <EvidenceScopeNotice copy={copy} scope={scope} />
        <fieldset disabled={!create.ready || create.pending || !scope.eligible || create.blocked}>
          <div className="merchant-field-grid">
            <SelectField
              name="metric"
              label={copy.value.metric}
              required
              value={metric}
              onChange={setMetric}
              options={metrics.map((value) => ({ value, label: copy.status.metric[value] }))}
            />
            <SelectField
              name="phase"
              label={copy.value.phase}
              required
              options={phases.map((value) => ({ value, label: copy.status.phase[value] }))}
            />
            <SelectField name="source" label={copy.fields.source} required options={sourceOptions(copy)} />
            <TextField name="observedAt" label={copy.fields.observedAt} type="datetime-local" required hint={copy.common.utc} />
            <TextField name="periodStart" label={copy.value.periodStart} type="date" />
            <TextField name="periodEnd" label={copy.value.periodEnd} type="date" />
          </div>
          <p className="form-note">{copy.value.metricHint} {copy.value.periodHint}</p>
          {metricUnits[metric] === null ? (
            <TextAreaField name="qualitativeText" label={copy.value.qualitative} required maxLength={1000} rows={3} dir="auto" />
          ) : (
            <TextField
              name="numericValue"
              label={copy.value.numericValue}
              required
              dir="ltr"
              placeholder={metricUnits[metric] === "seconds" ? "12.5" : "3"}
              hint={`${copy.value.numericHint} ${copy.value.suggestedRange}`}
            />
          )}
          <TextAreaField name="comparisonContext" label={copy.value.comparisonContext} required maxLength={500} rows={2} dir="auto" hint={copy.value.comparisonHint} />
          <TextAreaField name="limitations" label={copy.value.limitations} maxLength={500} rows={2} dir="auto" />
        </fieldset>
        {create.notice ? <p className="form-success" role="status">{create.notice}</p> : null}
        <div className="actions">
          <button ref={createTrigger} className="button" type="submit" disabled={!create.ready || !scope.eligible || scope.changed || create.pending || create.blocked} aria-busy={create.pending || undefined}>
            {create.pending ? copy.value.submitting : copy.value.submit}
          </button>
        </div>
      </form>
        </details>

    </section>
    </div>
  );
}
