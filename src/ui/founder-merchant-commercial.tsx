"use client";

import { useRef, useState, type FormEvent } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { getJson, postJson } from "./api";
import { CheckField, SelectField, TextAreaField, TextField } from "./form-fields";
import { FounderStepUp, FounderStepUpNotice } from "./founder-step-up";
import { useDiscoveryRecordTarget, useDiscoverySubmit, useOperationKey } from "./founder-discovery-submit";
import { DiscoveryPickerField, DiscoveryPickerNavigation, useDiscoveryPicker, type PickerPage } from "./founder-discovery-picker";
import type { EvidenceScope } from "./founder-evidence-scope";
import { formatFounderDateTime } from "./founder-format";
import {
  formatMinorUnits, instantFromUtcInput, utcInputValue, localized, minorUnitsFromAmount, minorUnitsToInput, optionalText,
} from "./merchant-discovery-view";

export type CommercialRecord = {
  id: string;
  storeId: string | null;
  recordType: "offer" | "response" | "payment" | "renewal";
  offerId: string | null;
  amountMinor: number | null;
  currency: "EGP" | "SAR" | null;
  billingInterval: "one_time" | "monthly" | "annual" | null;
  offerTerms: string | null;
  responseState: string | null;
  source: string;
  reference: string | null;
  notes: string | null;
  observedAt: string;
  createdAt: string;
  supersedesId: string | null;
  retractionReason: string | null;
};

export type CommercialOffer = CommercialRecord & {
  recordType: "offer";
  responseStatus: string;
  latestResponse: { responseState: string | null; observedAt: string } | null;
};

export type CommercialSummary = {
  profileResponseStatus: string;
  hasEffectiveOffer: boolean;
  hasAcceptedOffer: boolean;
  hasRecordedPayment: boolean;
  hasRecordedRenewal: boolean;
  offeredTotalsByCurrency: Record<"EGP" | "SAR", string>;
  paidTotalsByCurrency: Record<"EGP" | "SAR", string>;
  renewedTotalsByCurrency: Record<"EGP" | "SAR", string>;
  effectivePreviewTruncated: boolean;
  offers: CommercialOffer[];
};

export type CommercialHistory = CommercialRecord & {
  effective: boolean;
  isRetraction: boolean;
  isSuperseded: boolean;
};

export type OfferChoice = {
  id: string;
  amountMinor: number | null;
  currency: "EGP" | "SAR" | null;
  billingInterval: "one_time" | "monthly" | "annual" | null;
  observedAt: string;
  offerTerms: string | null;
};

type MutationResult = { profileId: string; evidenceId: string; recordType: string; replayed: boolean };

const responseStates = ["interested", "accepted", "declined", "considering", "no_response"] as const;
const intervals = ["one_time", "monthly", "annual"] as const;
const renewalIntervals = ["monthly", "annual"] as const;
const currencies = ["EGP", "SAR"] as const;

function options(map: Record<string, string>, values: readonly string[]) {
  return values.map((value) => ({ value, label: map[value] ?? value }));
}

function sourceOptions(copy: MerchantDiscoveryCopy) {
  return options({
    founder_observed: copy.status.source.founder_observed,
    merchant_reported: copy.status.source.merchant_reported,
    manual_record: copy.status.source.manual_record,
  }, ["founder_observed", "merchant_reported", "manual_record"]);
}

export function MerchantCommercial({
  locale, csrf, copy, errors, profileId, scope, summary, history, offers, storeLabels,
}: {
  locale: "ar" | "en";
  csrf: string;
  copy: MerchantDiscoveryCopy;
  errors: IdentityCopy["errors"];
  profileId: string;
  scope: EvidenceScope;
  summary: CommercialSummary;
  history: CommercialHistory[];
  offers: PickerPage<OfferChoice>;
  storeLabels: Record<string, string>;
}) {
  const [reviewed, setReviewed] = useState<EvidenceScope | null>(null);
  const [latest, setLatest] = useState(scope);
  const [refreshedOffers, setRefreshedOffers] = useState<{ revision: number; page: PickerPage<OfferChoice> }>();
  const [reviewRequired, setReviewRequired] = useState(false);
  const [offerEpoch, setOfferEpoch] = useState(0);
  const current = latest.revision >= scope.revision ? latest : scope;
  const revisionForWrite = reviewed?.revision ?? current.revision;
  const archived = current.archivedAt !== null;
  const needsReview = reviewRequired || current.revision !== revisionForWrite;
  const picker = useDiscoveryPicker(
    refreshedOffers?.revision === revisionForWrite ? refreshedOffers.page
      : scope.revision === revisionForWrite ? offers : { items: [], nextCursor: null },
    `/api/admin/merchants/${profileId}/commercial`, `${revisionForWrite}:${offerEpoch}`, revisionForWrite,
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [actionFormError, setActionFormError] = useState<string | null>(null);
  const lastAction = useRef<"correct" | "retract">("correct");
  const offerTrigger = useRef<HTMLButtonElement>(null);
  const responseTrigger = useRef<HTMLButtonElement>(null);
  const paymentTrigger = useRef<HTMLButtonElement>(null);
  const renewalTrigger = useRef<HTMLButtonElement>(null);
  const activeRecord = useDiscoveryRecordTarget();
  const offerKey = useOperationKey();
  const responseKey = useOperationKey();
  const paymentKey = useOperationKey();
  const renewalKey = useOperationKey();
  const actionKey = useOperationKey();

  function rememberDraftScope() {
    setReviewed((previous) => previous ?? current);
  }

  async function refreshOffers({ review = false, resetTargets = false } = {}): Promise<boolean> {
    try {
      const result = await getJson<PickerPage<OfferChoice> & { scope: EvidenceScope }>(
        `/api/admin/merchants/${profileId}/commercial`,
        { timeoutMs: 10_000 },
      );
      setLatest(result.scope);
      setRefreshedOffers({ revision: result.scope.revision, page: result });
      if (review) setReviewRequired(true);
      if (resetTargets) setOfferEpoch((value) => value + 1);
      return true;
    } catch {
      return false;
    }
  }

  function hook(success: string) {
    return {
      errors,
      success: () => success,
      conflict: () => refreshOffers({ review: true }),
      conflictMessage: copy.profile.commercialConflict,
      refreshFailedMessage: copy.profile.commercialConflictRefreshFailed,
      postWriteRefreshFailedMessage: copy.profile.savedRefreshFailed,
      networkMessage: errors.network,
    } as const;
  }

  const offerSubmit = useDiscoverySubmit<MutationResult>({
    ...hook(copy.profile.recordSuccess), trigger: offerTrigger, resetOperation: offerKey.reset,
    after: () => refreshOffers(),
  });
  const responseSubmit = useDiscoverySubmit<MutationResult>({
    ...hook(copy.profile.recordSuccess), trigger: responseTrigger, resetOperation: responseKey.reset,
  });
  const paymentSubmit = useDiscoverySubmit<MutationResult>({
    ...hook(copy.profile.recordSuccess), trigger: paymentTrigger, resetOperation: paymentKey.reset,
  });
  const renewalSubmit = useDiscoverySubmit<MutationResult>({
    ...hook(copy.profile.recordSuccess), trigger: renewalTrigger, resetOperation: renewalKey.reset,
  });
  const action = useDiscoverySubmit<MutationResult>({
    ...hook(copy.profile.correctSuccess),
    trigger: activeRecord.trigger,
    resetOperation: actionKey.reset,
    after: ({ recordType }) => recordType === "offer" ? refreshOffers({ resetTargets: true }) : Promise.resolve(true),
    success: () => lastAction.current === "retract" ? copy.profile.retractSuccess : copy.profile.correctSuccess,
  });

  function amount(form: FormData, name: string): number | null {
    const value = optionalText(form, name);
    if (!value) return null;
    const minor = minorUnitsFromAmount(value);
    return minor === null ? null : Number(minor);
  }

  function commonFields(form: FormData, original?: string) {
    return {
      source: optionalText(form, "source"),
      observedAt: instantFromUtcInput(form, "observedAt", original),
      reference: optionalText(form, "reference") ?? null,
      notes: optionalText(form, "notes") ?? null,
    };
  }

  async function submitOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canOffer) return;
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const amountMinor = amount(form, "amount");
    const currency = optionalText(form, "currency");
    const billingInterval = optionalText(form, "billingInterval");
    const offerTerms = optionalText(form, "offerTerms");
    const common = commonFields(form);
    if (amountMinor === null || !currency || !billingInterval || !offerTerms || !common.source || !common.observedAt) {
      setFormError(errors.invalid_input);
      return;
    }
    await offerSubmit.run(async () => {
      const payload = {
        command: "offer",
        operationKey: offerKey.keyFor({ amountMinor, currency, billingInterval, offerTerms, ...common, revision: revisionForWrite }),
        expectedRevision: revisionForWrite,
        amountMinor, currency, billingInterval, offerTerms, ...common,
      };
      return postJson<MutationResult>(`/api/admin/merchants/${profileId}/commercial`, payload, { csrf });
    });
  }

  async function submitResponse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRecordAgainstOffer) return;
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const offerId = optionalText(form, "offerId");
    const responseState = optionalText(form, "responseState");
    const common = commonFields(form);
    if (!offerId || !responseState || !common.source || !common.observedAt) {
      setFormError(errors.invalid_input);
      return;
    }
    await responseSubmit.run(async () => {
      const payload = {
        command: "response",
        operationKey: responseKey.keyFor({ offerId, responseState, ...common, revision: revisionForWrite }),
        expectedRevision: revisionForWrite,
        offerId, responseState, ...common,
      };
      return postJson<MutationResult>(`/api/admin/merchants/${profileId}/commercial`, payload, { csrf });
    });
  }

  async function submitPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRecordAgainstOffer) return;
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const offerId = optionalText(form, "offerId");
    const amountMinor = amount(form, "amount");
    const currency = optionalText(form, "currency");
    const common = commonFields(form);
    if (!offerId || amountMinor === null || !currency || !common.source || !common.observedAt) {
      setFormError(errors.invalid_input);
      return;
    }
    await paymentSubmit.run(async () => {
      const payload = {
        command: "payment",
        operationKey: paymentKey.keyFor({ offerId, amountMinor, currency, ...common, revision: revisionForWrite }),
        expectedRevision: revisionForWrite,
        offerId, amountMinor, currency, ...common,
      };
      return postJson<MutationResult>(`/api/admin/merchants/${profileId}/commercial`, payload, { csrf });
    });
  }

  async function submitRenewal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRecordAgainstOffer) return;
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const offerId = optionalText(form, "offerId");
    const billingInterval = optionalText(form, "billingInterval");
    const amountMinor = amount(form, "amount");
    const currency = optionalText(form, "currency");
    const common = commonFields(form);
    if (!offerId || !billingInterval || !common.source || !common.observedAt
      || (amountMinor === null) !== (currency === undefined) || (amountMinor === null && optionalText(form, "amount"))) {
      setFormError(errors.invalid_input);
      return;
    }
    await renewalSubmit.run(async () => {
      const payload = {
        command: "renewal",
        operationKey: renewalKey.keyFor({ offerId, billingInterval, amountMinor, currency, ...common, revision: revisionForWrite }),
        expectedRevision: revisionForWrite,
        offerId, billingInterval,
        ...(amountMinor !== null ? { amountMinor, currency } : {}),
        ...common,
      };
      return postJson<MutationResult>(`/api/admin/merchants/${profileId}/commercial`, payload, { csrf });
    });
  }

  async function submitCorrection(event: FormEvent<HTMLFormElement>, record: CommercialHistory) {
    event.preventDefault();
    if (!canOffer) return;
    action.resetStatus();
    activeRecord.select(event, record.id, "correct");
    setActionFormError(null);
    const form = new FormData(event.currentTarget);
    const common = commonFields(form, record.observedAt);
    if (!common.source || !common.observedAt) {
      setActionFormError(errors.invalid_input);
      return;
    }
    const extra: Record<string, unknown> = {};
    if (record.recordType === "offer") {
      const amountMinor = amount(form, "amount");
      const currency = optionalText(form, "currency");
      const billingInterval = optionalText(form, "billingInterval");
      const offerTerms = optionalText(form, "offerTerms");
      if (amountMinor === null || !currency || !billingInterval || !offerTerms) {
        setActionFormError(errors.invalid_input);
        return;
      }
      Object.assign(extra, { amountMinor, currency, billingInterval, offerTerms });
    } else if (record.recordType === "response") {
      const responseState = optionalText(form, "responseState");
      if (!responseState) {
        setActionFormError(errors.invalid_input);
        return;
      }
      extra.responseState = responseState;
    } else if (record.recordType === "payment") {
      const amountMinor = amount(form, "amount");
      const currency = optionalText(form, "currency");
      if (amountMinor === null || !currency) {
        setActionFormError(errors.invalid_input);
        return;
      }
      Object.assign(extra, { amountMinor, currency });
    } else {
      const billingInterval = optionalText(form, "billingInterval");
      const amountMinor = amount(form, "amount");
      const currency = optionalText(form, "currency");
      if (!billingInterval || (amountMinor === null) !== (currency === undefined)
        || (amountMinor === null && optionalText(form, "amount"))) {
        setActionFormError(errors.invalid_input);
        return;
      }
      extra.billingInterval = billingInterval;
      Object.assign(extra, { amountMinor, currency: currency ?? null });
    }
    lastAction.current = "correct";
    await action.run(async () => {
      const payload = {
        command: "correct",
        operationKey: actionKey.keyFor({ supersedesId: record.id, extra, ...common, revision: revisionForWrite }),
        supersedesId: record.id,
        expectedRevision: revisionForWrite,
        ...common,
        ...extra,
      };
      return postJson<MutationResult>(`/api/admin/merchants/${profileId}/commercial`, payload, { csrf });
    });
  }

  async function submitRetraction(event: FormEvent<HTMLFormElement>, recordId: string) {
    event.preventDefault();
    if (!canOffer) return;
    action.resetStatus();
    activeRecord.select(event, recordId, "retract");
    setActionFormError(null);
    const form = new FormData(event.currentTarget);
    const reason = optionalText(form, "reason");
    if (!reason) {
      setActionFormError(errors.invalid_input);
      return;
    }
    lastAction.current = "retract";
    await action.run(async () => {
      const payload = {
        command: "retract",
        operationKey: actionKey.keyFor({ supersedesId: recordId, reason, revision: revisionForWrite }),
        supersedesId: recordId,
        expectedRevision: revisionForWrite,
        retractionReason: reason,
      };
      return postJson<MutationResult>(`/api/admin/merchants/${profileId}/commercial`, payload, { csrf });
    });
  }

  const anyBlocked = offerSubmit.blocked || responseSubmit.blocked || paymentSubmit.blocked
    || renewalSubmit.blocked || action.blocked;
  const busy = offerSubmit.pending || responseSubmit.pending || paymentSubmit.pending || renewalSubmit.pending || action.pending;
  const canOffer = offerSubmit.ready && !archived && !anyBlocked && !needsReview && !busy;
  const canRecordAgainstOffer = canOffer && !picker.pending;
  const offerOptions = picker.page.items.map((offer) => ({
    value: offer.id,
    label: offerLabel(offer, locale, copy),
  }));
  const [offerConfirmation, setOfferConfirmation] = useState(0);
  const resetOfferConfirmation = () => setOfferConfirmation((value) => value + 1);
  const total = (values: Record<"EGP" | "SAR", string>) => (
    <div className="merchant-totals">
      {currencies.map((currency) => (
        <span key={currency} className="numeric" dir="ltr">{formatMinorUnits(values[currency])} {currency}</span>
      ))}
    </div>
  );

  return (
    <div className="merchant-stack">
      <section className="panel" aria-labelledby="merchant-commercial-summary">
        <h2 id="merchant-commercial-summary">{copy.profile.summaryTitle}</h2>
        <p className="muted">{copy.profile.commercialDescription}</p>
        <dl className="console-facts">
          <div>
            <dt>{copy.profile.responseStatus}</dt>
            <dd><span className="badge badge-tone-info">{localized(copy.status.response, summary.profileResponseStatus) ?? summary.profileResponseStatus}</span></dd>
          </div>
          <div><dt>{copy.profile.hasOffer}</dt><dd>{summary.hasEffectiveOffer ? copy.common.yes : copy.common.no}</dd></div>
          <div><dt>{copy.profile.hasAccepted}</dt><dd>{summary.hasAcceptedOffer ? copy.common.yes : copy.common.no}</dd></div>
          <div><dt>{copy.profile.hasPayment}</dt><dd>{summary.hasRecordedPayment ? copy.common.yes : copy.common.no}</dd></div>
          <div><dt>{copy.profile.hasRenewal}</dt><dd>{summary.hasRecordedRenewal ? copy.common.yes : copy.common.no}</dd></div>
        </dl>
        <div className="merchant-total-groups">
          <div><h3>{copy.profile.offeredTotals}</h3>{total(summary.offeredTotalsByCurrency)}</div>
          <div><h3>{copy.profile.paidTotals}</h3>{total(summary.paidTotalsByCurrency)}</div>
          <div><h3>{copy.profile.renewedTotals}</h3>{total(summary.renewedTotalsByCurrency)}</div>
        </div>
        <p className="form-note">{copy.profile.totalsNote} {copy.profile.currencyNote} {copy.profile.exactNote}</p>

        <details className="merchant-field-group">
          <summary>{copy.profile.offersTitle}</summary>
          {summary.offers.length === 0 ? <p className="muted">{copy.profile.noOffers}</p> : (
          <ul className="merchant-evidence-list">
            {summary.offers.map((offer) => (
              <li key={offer.id} className="merchant-evidence-item">
                <div className="merchant-evidence-head">
                  <h4>{copy.profile.offerVersion} <span className="numeric" dir="ltr">{formatMinorUnits(offer.amountMinor ?? 0)} {offer.currency}</span></h4>
                  <span className="badge badge-tone-info">{localized(copy.status.response, offer.responseStatus) ?? offer.responseStatus}</span>
                </div>
                <dl className="merchant-evidence-meta">
                  <div><dt>{copy.fields.billingInterval}</dt><dd>{offer.billingInterval ? copy.status.interval[offer.billingInterval] : copy.common.notRecorded}</dd></div>
                  <div><dt>{copy.fields.observedAt}</dt><dd>{formatFounderDateTime(locale, offer.observedAt)} UTC</dd></div>
                  <div><dt>{copy.profile.offerTermsLabel}</dt><dd dir="auto">{offer.offerTerms}</dd></div>
                  <div><dt>{copy.notes.storeAtTime}</dt><dd><bdi>{offer.storeId
                    ? storeLabels[offer.storeId] ?? copy.common.unknown : copy.common.profileOnly}</bdi></dd></div>
                  <div>
                    <dt>{copy.profile.latestResponse}</dt>
                    <dd>
                      {offer.latestResponse
                        ? `${localized(copy.status.response, offer.latestResponse.responseState) ?? copy.common.unknown} · ${formatFounderDateTime(locale, offer.latestResponse.observedAt)} UTC`
                        : copy.profile.noResponse}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}
          {summary.effectivePreviewTruncated ? <p className="form-notice">{copy.profile.previewTruncated}</p> : null}
        </details>
      </section>

      <section className="panel" aria-labelledby="merchant-commercial-record" onChangeCapture={rememberDraftScope}>
        <h2 id="merchant-commercial-record">{copy.profile.recordOffer}</h2>
        <p className="muted">{copy.profile.correctionNote}</p>
        {archived ? <p className="form-notice">{copy.profile.editArchived}</p> : null}
        {formError ? <p className="form-error" role="alert">{formError}</p> : null}
        <p className="form-note">{copy.common.evidenceScope}: <bdi>{current.storeName ?? copy.common.profileOnly}</bdi></p>
        {needsReview ? (
          <div className="form-notice">
            <p role="alert">{copy.profile.commercialConflict}</p>
            <button type="button" className="button button-secondary" disabled={anyBlocked || busy} onClick={() => {
              setReviewed(current);
              setReviewRequired(false);
              setOfferEpoch((value) => value + 1);
              resetOfferConfirmation();
            }}>{copy.common.acceptScope}</button>
          </div>
        ) : null}
        {[offerSubmit, responseSubmit, paymentSubmit, renewalSubmit, action].filter((submit) => submit.blocked).map((submit) => (
          <button key={submit.error} type="button" className="button button-secondary" disabled={busy} onClick={submit.retryRefresh}>{copy.common.retry}</button>
        ))}
        {(offers.nextCursor || picker.page.nextCursor || offerEpoch > 0) && !needsReview
          ? <DiscoveryPickerNavigation copy={copy} picker={picker} /> : null}

        <details className="merchant-field-group">
          <summary>{copy.profile.recordOffer}</summary>
          <form className="merchant-form" onSubmit={submitOffer}>
            <p className="form-note">{copy.profile.recordOfferBody}</p>
            <fieldset disabled={!canOffer}>
              <div className="merchant-field-grid">
                <TextField name="amount" label={copy.fields.amount} required dir="ltr" />
                <SelectField name="currency" label={copy.fields.currency} required options={currencies.map((value) => ({ value, label: value }))} />
                <SelectField name="billingInterval" label={copy.fields.billingInterval} required options={options(copy.status.interval, intervals)} />
                <SelectField name="source" label={copy.fields.source} required options={sourceOptions(copy)} />
                <TextField name="observedAt" label={copy.fields.observedAt} type="datetime-local" required hint={copy.common.utc} />
                <TextField name="reference" label={copy.fields.reference} maxLength={240} dir="ltr" />
              </div>
              <TextAreaField name="offerTerms" label={copy.fields.offerTerms} required maxLength={1000} rows={2} dir="auto" />
              <TextAreaField name="notes" label={copy.fields.notes} maxLength={1000} rows={2} dir="auto" />
            </fieldset>
            {offerSubmit.error ? <p className="form-error" role="alert">{offerSubmit.error}</p> : null}
            {offerSubmit.notice ? <p className="form-success" role="status">{offerSubmit.notice}</p> : null}
            <button ref={offerTrigger} className="button" type="submit" disabled={!canOffer || offerSubmit.pending}>
              {offerSubmit.pending ? copy.profile.submitting : copy.profile.submitRecord}
            </button>
          </form>
            {offerSubmit.stepUp.required ? (
              <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={offerSubmit.stepUp.verified} onCancel={offerSubmit.stepUp.cancelled} />
            ) : null}
            {offerSubmit.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={offerSubmit.stepUp.notice} /> : null}
        </details>

        <details className="merchant-field-group">
          <summary>{copy.profile.recordResponse}</summary>
          <form className="merchant-form" onSubmit={submitResponse}>
            <p className="form-note">{copy.profile.recordResponseBody}</p>
            <fieldset disabled={!canRecordAgainstOffer}>
              <div className="merchant-field-grid">
                <DiscoveryPickerField key={offerEpoch} name="offerId" label={copy.profile.responseFor} placeholder={copy.profile.responseFor} options={offerOptions} />
                <SelectField name="responseState" label={copy.fields.responseState} required options={options(copy.status.response, responseStates)} />
                <SelectField name="source" label={copy.fields.source} required options={sourceOptions(copy)} />
                <TextField name="observedAt" label={copy.fields.observedAt} type="datetime-local" required hint={copy.common.utc} />
                <TextField name="reference" label={copy.fields.reference} maxLength={240} dir="ltr" />
              </div>
              <TextAreaField name="notes" label={copy.fields.notes} maxLength={1000} rows={2} dir="auto" />
            </fieldset>
            {responseSubmit.error ? <p className="form-error" role="alert">{responseSubmit.error}</p> : null}
            {responseSubmit.notice ? <p className="form-success" role="status">{responseSubmit.notice}</p> : null}
            <button ref={responseTrigger} className="button" type="submit" disabled={!canRecordAgainstOffer || responseSubmit.pending}>
              {responseSubmit.pending ? copy.profile.submitting : copy.profile.submitRecord}
            </button>
            {offerOptions.length === 0 ? <p className="form-note">{copy.profile.noOffers}</p> : null}
          </form>
            {responseSubmit.stepUp.required ? (
              <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={responseSubmit.stepUp.verified} onCancel={responseSubmit.stepUp.cancelled} />
            ) : null}
            {responseSubmit.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={responseSubmit.stepUp.notice} /> : null}
        </details>

        <details className="merchant-field-group">
          <summary>{copy.profile.recordPayment}</summary>
          <form className="merchant-form" onSubmit={submitPayment}>
            <p className="form-note">{copy.profile.recordPaymentBody}</p>
            <fieldset disabled={!canRecordAgainstOffer}>
              <div className="merchant-field-grid">
                <DiscoveryPickerField key={offerEpoch} name="offerId" label={copy.profile.paymentFor} placeholder={copy.profile.paymentFor} options={offerOptions} onSelect={resetOfferConfirmation} />
                <TextField name="amount" label={copy.fields.amount} required dir="ltr" />
                <SelectField name="currency" label={copy.fields.currency} required options={currencies.map((value) => ({ value, label: value }))} />
                <SelectField name="source" label={copy.fields.source} required options={sourceOptions(copy)} />
                <TextField name="observedAt" label={copy.fields.observedAt} type="datetime-local" required hint={copy.common.utc} />
                <TextField name="reference" label={copy.fields.reference} maxLength={240} dir="ltr" />
              </div>
              <TextAreaField name="notes" label={copy.fields.notes} maxLength={1000} rows={2} dir="auto" />
              <CheckField key={offerConfirmation} name="confirm" label={copy.profile.paymentConfirm} required />
            </fieldset>
            {paymentSubmit.error ? <p className="form-error" role="alert">{paymentSubmit.error}</p> : null}
            {paymentSubmit.notice ? <p className="form-success" role="status">{paymentSubmit.notice}</p> : null}
            <button ref={paymentTrigger} className="button" type="submit" disabled={!canRecordAgainstOffer || paymentSubmit.pending}>
              {paymentSubmit.pending ? copy.profile.submitting : copy.profile.submitRecord}
            </button>
          </form>
            {paymentSubmit.stepUp.required ? (
              <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={paymentSubmit.stepUp.verified} onCancel={paymentSubmit.stepUp.cancelled} />
            ) : null}
            {paymentSubmit.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={paymentSubmit.stepUp.notice} /> : null}
        </details>

        <details className="merchant-field-group">
          <summary>{copy.profile.recordRenewal}</summary>
          <form className="merchant-form" onSubmit={submitRenewal}>
            <p className="form-note">{copy.profile.recordRenewalBody}</p>
            <fieldset disabled={!canRecordAgainstOffer}>
              <div className="merchant-field-grid">
                <DiscoveryPickerField key={offerEpoch} name="offerId" label={copy.profile.renewalFor} placeholder={copy.profile.renewalFor} options={offerOptions} onSelect={resetOfferConfirmation} />
                <SelectField name="billingInterval" label={copy.fields.billingInterval} required options={options(copy.status.interval, renewalIntervals)} />
                <TextField name="amount" label={copy.profile.amountOptional} dir="ltr" />
                <SelectField name="currency" label={copy.profile.currencyOptional} includeEmpty={copy.profile.currencyOptional} options={currencies.map((value) => ({ value, label: value }))} />
                <SelectField name="source" label={copy.fields.source} required options={sourceOptions(copy)} />
                <TextField name="observedAt" label={copy.fields.observedAt} type="datetime-local" required hint={copy.common.utc} />
                <TextField name="reference" label={copy.fields.reference} maxLength={240} dir="ltr" />
              </div>
              <TextAreaField name="notes" label={copy.fields.notes} maxLength={1000} rows={2} dir="auto" />
              <CheckField key={offerConfirmation} name="confirm" label={copy.profile.renewalConfirm} required />
            </fieldset>
            {renewalSubmit.error ? <p className="form-error" role="alert">{renewalSubmit.error}</p> : null}
            {renewalSubmit.notice ? <p className="form-success" role="status">{renewalSubmit.notice}</p> : null}
            <button ref={renewalTrigger} className="button" type="submit" disabled={!canRecordAgainstOffer || renewalSubmit.pending}>
              {renewalSubmit.pending ? copy.profile.submitting : copy.profile.submitRecord}
            </button>
          </form>
            {renewalSubmit.stepUp.required ? (
              <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={renewalSubmit.stepUp.verified} onCancel={renewalSubmit.stepUp.cancelled} />
            ) : null}
            {renewalSubmit.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={renewalSubmit.stepUp.notice} /> : null}
        </details>
      </section>

      <section className="panel" aria-labelledby="merchant-commercial-history" onChangeCapture={rememberDraftScope}>
        <h2 id="merchant-commercial-history">{copy.profile.historyTitle}</h2>
        <p className="muted">{copy.profile.historyDescription}</p>
        {action.notice && !history.some(({ id }) => id === activeRecord.target?.id)
          ? <p className="form-success" role="status">{action.notice}</p> : null}
        {history.length === 0 ? <p className="muted">{copy.profile.historyEmpty}</p> : (
          <ul className="merchant-evidence-list">
            {history.map((record) => {
              const retracted = record.retractionReason !== null || record.isRetraction;
              return (
                <li key={record.id} className="merchant-evidence-item">
                  {activeRecord.target?.id === record.id ? <>
                    {actionFormError || action.error ? <p className="form-error" role="alert">{actionFormError ?? action.error}</p> : null}
                    {action.notice ? <p className="form-success" role="status">{action.notice}</p> : null}
                    {action.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={action.stepUp.notice} /> : null}
                  </> : null}
                  <div className="merchant-evidence-head">
                    <h3>{copy.status.recordType[record.recordType]}</h3>
                    <div className="merchant-badges">
                      <span className={`badge ${record.effective ? "badge-tone-success" : "badge-tone-neutral"}`}>
                        {retracted ? copy.common.retracted : record.effective ? copy.common.effective : copy.common.superseded}
                      </span>
                      <span className="badge badge-tone-neutral">{localized(copy.status.source, record.source) ?? record.source}</span>
                      {record.storeId ? (
                        <span className="badge badge-tone-neutral">
                          {copy.notes.storeAtTime}: {storeLabels[record.storeId] ?? copy.common.unknown}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <dl className="merchant-evidence-meta">
                    {record.amountMinor !== null ? (
                      <div><dt>{copy.fields.amount}</dt><dd className="numeric" dir="ltr">{formatMinorUnits(record.amountMinor)} {record.currency}</dd></div>
                    ) : null}
                    {record.recordType === "response" && record.responseState ? (
                      <div><dt>{copy.fields.responseState}</dt><dd>{localized(copy.status.response, record.responseState) ?? record.responseState}</dd></div>
                    ) : null}
                    {record.offerTerms ? <div><dt>{copy.fields.offerTerms}</dt><dd dir="auto">{record.offerTerms}</dd></div> : null}
                    {record.billingInterval ? <div><dt>{copy.fields.billingInterval}</dt><dd>{copy.status.interval[record.billingInterval]}</dd></div> : null}
                    {record.offerId ? <div><dt>{copy.fields.offerId}</dt><dd className="numeric" dir="ltr">{record.offerId}</dd></div> : null}
                    <div><dt>{copy.fields.observedAt}</dt><dd>{formatFounderDateTime(locale, record.observedAt)} UTC</dd></div>
                    <div><dt>{copy.fields.createdAt}</dt><dd>{formatFounderDateTime(locale, record.createdAt)} UTC</dd></div>
                    {record.reference ? <div><dt>{copy.fields.reference}</dt><dd dir="auto">{record.reference}</dd></div> : null}
                    {record.notes ? <div><dt>{copy.fields.notes}</dt><dd dir="auto">{record.notes}</dd></div> : null}
                    {record.retractionReason ? <div><dt>{copy.fields.retractionReason}</dt><dd dir="auto">{record.retractionReason}</dd></div> : null}
                  </dl>
                  {record.effective && !retracted ? (
                    <div className="merchant-evidence-actions">
                      <details className="merchant-evidence-detail">
                        <summary>{copy.profile.correct}</summary>
                        <form className="merchant-form" onSubmit={(event) => submitCorrection(event, record)}>
                          <fieldset disabled={!canOffer}>
                            {record.recordType === "offer" ? (
                              <>
                                <div className="merchant-field-grid">
                                  <TextField name="amount" label={copy.fields.amount} required dir="ltr" defaultValue={record.amountMinor !== null ? minorUnitsToInput(record.amountMinor).replaceAll(",", "") : ""} />
                                  <SelectField name="currency" label={copy.fields.currency} required defaultValue={record.currency ?? "EGP"} options={currencies.map((value) => ({ value, label: value }))} />
                                  <SelectField name="billingInterval" label={copy.fields.billingInterval} required defaultValue={record.billingInterval ?? "one_time"} options={options(copy.status.interval, intervals)} />
                                </div>
                                <TextAreaField name="offerTerms" label={copy.fields.offerTerms} required maxLength={1000} rows={2} defaultValue={record.offerTerms ?? ""} dir="auto" />
                              </>
                            ) : null}
                            {record.recordType === "response" ? (
                              <SelectField name="responseState" label={copy.fields.responseState} required defaultValue={record.responseState ?? ""} options={options(copy.status.response, responseStates)} />
                            ) : null}
                            {record.recordType === "payment" ? (
                              <div className="merchant-field-grid">
                                <TextField name="amount" label={copy.fields.amount} required dir="ltr" defaultValue={record.amountMinor !== null ? minorUnitsToInput(record.amountMinor) : ""} />
                                <SelectField name="currency" label={copy.fields.currency} required defaultValue={record.currency ?? "EGP"} options={currencies.map((value) => ({ value, label: value }))} />
                              </div>
                            ) : null}
                            {record.recordType === "renewal" ? (
                              <div className="merchant-field-grid">
                                <SelectField name="billingInterval" label={copy.fields.billingInterval} required defaultValue={record.billingInterval ?? "monthly"} options={options(copy.status.interval, renewalIntervals)} />
                                <TextField name="amount" label={copy.profile.amountOptional} dir="ltr" defaultValue={record.amountMinor !== null ? minorUnitsToInput(record.amountMinor) : ""} />
                                <SelectField name="currency" label={copy.profile.currencyOptional} includeEmpty={copy.profile.currencyOptional} defaultValue={record.currency ?? ""} options={currencies.map((value) => ({ value, label: value }))} />
                              </div>
                            ) : null}
                            <div className="merchant-field-grid">
                              <SelectField name="source" label={copy.fields.source} required defaultValue={record.source} options={sourceOptions(copy)} />
                              <TextField name="observedAt" label={copy.fields.observedAt} type="datetime-local" required defaultValue={utcInputValue(record.observedAt)} />
                              <TextField name="reference" label={copy.fields.reference} maxLength={240} defaultValue={record.reference ?? ""} dir="ltr" />
                            </div>
                            <TextAreaField name="notes" label={copy.fields.notes} maxLength={1000} rows={2} defaultValue={record.notes ?? ""} dir="auto" />
                          </fieldset>
                          <CheckField key={offerEpoch} name="confirm" label={copy.profile.correctConfirm} required />
                          <button className="button button-small" type="submit" disabled={!canOffer}>
                            {action.pending ? copy.common.saving : copy.profile.correct}
                          </button>
                        </form>
                          {action.stepUp.required && activeRecord.matches(record.id, "correct") ? (
                            <FounderStepUp locale={locale} errors={errors} csrf={csrf} onVerified={action.stepUp.verified} onCancel={action.stepUp.cancelled} />
                          ) : null}
                      </details>
                      <details className="merchant-evidence-detail">
                        <summary>{copy.profile.retract}</summary>
                        <form className="merchant-form" onSubmit={(event) => submitRetraction(event, record.id)}>
                          <fieldset disabled={!canOffer}>
                            <TextAreaField name="reason" label={copy.fields.retractionReason} required maxLength={500} rows={2} dir="auto" />
                            <CheckField name="confirm" label={copy.profile.retractConfirm} required />
                          </fieldset>
                          <button className="button button-secondary button-small" type="submit" disabled={!canOffer}>
                            {copy.profile.retract}
                          </button>
                        </form>
                          {action.stepUp.required && activeRecord.matches(record.id, "retract") ? (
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
        <p className="form-note">{copy.profile.correctionNote}</p>
      </section>
    </div>
  );
}

function offerLabel(offer: OfferChoice, locale: "en" | "ar", copy: MerchantDiscoveryCopy): string {
  const amount = offer.amountMinor !== null ? formatMinorUnits(offer.amountMinor) : "—";
  return `${amount} ${offer.currency ?? ""} · ${localized(copy.status.interval, offer.billingInterval) ?? ""} · ${formatFounderDateTime(locale, offer.observedAt)} UTC · ${offer.offerTerms?.slice(0, 72) ?? ""} · ${offer.id.slice(0, 8)}`;
}
