"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { postJson } from "./api";
import { SelectField, TextAreaField, TextField } from "./form-fields";
import { FounderStepUp, FounderStepUpNotice } from "./founder-step-up";
import { useDiscoverySubmit, useOperationKey } from "./founder-discovery-submit";
import { optionalDate, optionalInteger, optionalText } from "./merchant-discovery-view";

type CreateResult = { profileId: string; revision: number; changed: boolean; replayed: boolean };

const channels = ["telegram", "whatsapp", "instagram", "facebook", "marketplace", "web_store", "in_person", "other"] as const;

function options(map: Record<string, string>) {
  return Object.entries(map).map(([value, label]) => ({ value, label }));
}

export function MerchantAddProspect({
  locale, csrf, copy, errors,
}: {
  locale: "ar" | "en";
  csrf: string;
  copy: MerchantDiscoveryCopy;
  errors: IdentityCopy["errors"];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const submitTrigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const operationKey = useOperationKey();
  const submit = useDiscoverySubmit<CreateResult>({
    errors,
    trigger: submitTrigger,
    success: () => copy.directory.addSuccess,
    onSuccess: (result) => {
      setCreated(result.profileId);
      formRef.current?.reset();
      setOpen(false);
    },
    conflict: async () => true,
    conflictMessage: errors.conflict,
    refreshFailedMessage: copy.profile.conflictRefreshFailed,
    networkMessage: errors.network,
  });

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open) {
      if (!element.open) element.showModal();
      window.requestAnimationFrame(() => element.querySelector<HTMLInputElement>("input[name=displayName]")?.focus());
    } else if (element.open) {
      element.close();
    }
  }, [open]);

  function close() {
    if (submit.pending) return;
    setOpen(false);
    setFormError(null);
    window.requestAnimationFrame(() => trigger.current?.focus());
  }

  async function onFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const form = new FormData(event.currentTarget);
    const displayName = optionalText(form, "displayName");
    if (!displayName) {
      setFormError(copy.directory.requiredName);
      return;
    }
    const teams = optionalInteger(form, "teamSize");
    const weeklyMin = optionalInteger(form, "weeklyOrdersMin");
    const weeklyMax = optionalInteger(form, "weeklyOrdersMax");
    const catalogMin = optionalInteger(form, "catalogSizeMin");
    const catalogMax = optionalInteger(form, "catalogSizeMax");
    if ([teams, weeklyMin, weeklyMax, catalogMin, catalogMax].some((value) => Number.isNaN(value))) {
      setFormError(errors.invalid_input);
      return;
    }
    if (weeklyMin !== undefined && weeklyMax !== undefined && weeklyMin > weeklyMax) {
      setFormError(errors.invalid_input);
      return;
    }
    if (catalogMin !== undefined && catalogMax !== undefined && catalogMin > catalogMax) {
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
      weeklyOrdersMin: weeklyMin,
      weeklyOrdersMax: weeklyMax,
      catalogSizeMin: catalogMin,
      catalogSizeMax: catalogMax,
      variantComplexity: optionalText(form, "variantComplexity"),
      tools: optionalText(form, "tools"),
      teamSize: teams,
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
    const result = await submit.run(async () => {
      const operation = operationKey.keyFor(cleaned);
      return postJson<CreateResult>("/api/admin/merchants", { operationKey: operation, fields: cleaned }, { csrf });
    });
    if (result) operationKey.reset();
  }

  return (
    <>
      <div className="merchant-primary-action">
        <button ref={trigger} className="button" type="button" disabled={!submit.ready} onClick={() => { setOpen(true); submit.resetStatus(); }}>
          {copy.directory.add}
        </button>
      </div>
      {submit.notice ? (
        <div className="console-notice" role="status" tabIndex={-1}>
          {submit.notice}
          {created ? (
            <>
              {" "}
              <Link className="text-link" href={`/${locale}/admin/merchants/${created}`}>
                {copy.directory.addFollowUp}
              </Link>
            </>
          ) : null}
        </div>
      ) : null}

      <dialog
        ref={dialog}
        className="founder-confirmation merchant-dialog"
        aria-labelledby="merchant-add-title"
        onCancel={(event) => {
          if (submit.pending) event.preventDefault();
          else close();
        }}
        onClose={() => {
          if (open) setOpen(false);
        }}
      >
        <form ref={formRef} className="founder-confirmation-panel" onSubmit={onFormSubmit}>
          <h2 id="merchant-add-title">{copy.directory.addTitle}</h2>
          <p className="muted">{copy.directory.addBody}</p>
          <TextField
            name="displayName"
            label={copy.fields.displayName}
            required
            maxLength={160}
            dir="auto"
            autoComplete="off"
          />
          <details className="merchant-field-group">
            <summary>{copy.directory.identityFields}</summary>
            <div className="merchant-field-grid">
              <TextField name="businessName" label={copy.fields.businessName} maxLength={160} dir="auto" />
              <TextField name="market" label={copy.fields.market} maxLength={80} dir="auto" />
              <TextField name="country" label={copy.fields.country} maxLength={2} placeholder="EG" dir="ltr" />
              <TextField name="category" label={copy.fields.category} maxLength={100} dir="auto" />
              <SelectField name="segment" label={copy.fields.segment} includeEmpty={copy.common.optional} options={options(copy.status.segment)} />
              <SelectField
                name="primaryChannel"
                label={copy.fields.primaryChannel}
                includeEmpty={copy.common.optional}
                options={options(copy.status.channel)}
              />
            </div>
            <fieldset className="merchant-checkbox-fieldset">
              <legend>{copy.fields.otherChannels}</legend>
              <div className="merchant-checkbox-grid">
                {channels.map((channel) => (
                  <label key={channel}>
                    <input type="checkbox" name="otherChannels" value={channel} />
                    <span>{copy.status.channel[channel]}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </details>
          <details className="merchant-field-group">
            <summary>{copy.directory.operationsFields}</summary>
            <div className="merchant-field-grid">
              <TextField name="weeklyOrdersMin" label={copy.fields.weeklyOrdersMin} type="number" />
              <TextField name="weeklyOrdersMax" label={copy.fields.weeklyOrdersMax} type="number" />
              <TextField name="catalogSizeMin" label={copy.fields.catalogSizeMin} type="number" />
              <TextField name="catalogSizeMax" label={copy.fields.catalogSizeMax} type="number" />
              <SelectField
                name="variantComplexity"
                label={copy.fields.variantComplexity}
                includeEmpty={copy.common.optional}
                options={options(copy.status.complexity)}
              />
              <TextField name="tools" label={copy.fields.tools} maxLength={500} dir="auto" />
              <TextField name="teamSize" label={copy.fields.teamSize} type="number" />
              <SelectField
                name="deviceContext"
                label={copy.fields.deviceContext}
                includeEmpty={copy.common.optional}
                options={options(copy.status.device)}
              />
              <TextField name="paymentWorkflow" label={copy.fields.paymentWorkflow} maxLength={500} dir="auto" />
              <TextField name="shippingWorkflow" label={copy.fields.shippingWorkflow} maxLength={500} dir="auto" />
            </div>
          </details>
          <details className="merchant-field-group">
            <summary>{copy.directory.researchFields}</summary>
            <div className="merchant-field-grid">
              <SelectField
                name="researchState"
                label={copy.fields.researchState}
                includeEmpty={copy.common.optional}
                options={options(copy.status.research)}
              />
              <TextField name="interviewDate" label={copy.fields.interviewDate} type="date" />
              <TextField name="recruitmentSource" label={copy.fields.recruitmentSource} maxLength={160} dir="auto" />
              <TextAreaField name="primaryProblem" label={copy.fields.primaryProblem} maxLength={1000} dir="auto" />
              <TextAreaField name="reasonForInterest" label={copy.fields.reasonForInterest} maxLength={1000} dir="auto" />
              <TextAreaField name="evidenceContext" label={copy.fields.evidenceContext} maxLength={1000} dir="auto" />
            </div>
          </details>
          <details className="merchant-field-group">
            <summary>{copy.directory.pilotFields}</summary>
            <div className="merchant-field-grid">
              <SelectField
                name="pilotState"
                label={copy.fields.pilotState}
                includeEmpty={copy.common.optional}
                options={options(copy.status.pilot)}
              />
              <SelectField
                name="pilotType"
                label={copy.fields.pilotType}
                includeEmpty={copy.common.optional}
                options={options(copy.status.pilotType)}
              />
              <TextField name="pilotStartDate" label={copy.fields.pilotStartDate} type="date" />
              <TextField name="pilotEndDate" label={copy.fields.pilotEndDate} type="date" />
              <TextField name="pilotReviewDate" label={copy.fields.pilotReviewDate} type="date" />
              <TextField name="followUpDate" label={copy.fields.followUpDate} type="date" />
              <TextField name="nextAction" label={copy.fields.nextAction} maxLength={500} dir="auto" />
            </div>
          </details>
          {formError ? <p className="form-error" role="alert">{formError}</p> : null}
          {submit.error ? <p className="form-error" role="alert">{submit.error}</p> : null}
                    <div className="actions">
            <button ref={submitTrigger} className="button" type="submit" disabled={submit.pending || submit.blocked} aria-busy={submit.pending || undefined}>
              {submit.pending ? copy.directory.adding : copy.directory.addSubmit}
            </button>
            <button className="button button-secondary" type="button" disabled={submit.pending} onClick={close}>
              {copy.common.cancel}
            </button>
          </div>
        </form>
{submit.stepUp.required ? (
            <FounderStepUp
              locale={locale}
              errors={errors}
              csrf={csrf}
              onVerified={submit.stepUp.verified}
              onCancel={submit.stepUp.cancelled}
            />
          ) : null}
          {submit.stepUp.notice ? <FounderStepUpNotice locale={locale} notice={submit.stepUp.notice} /> : null}
      </dialog>
    </>
  );
}
