"use client";

import { useCallback, useState, type RefObject } from "react";
import { founderMfaCopy } from "@/i18n/founder-mfa";
import type { IdentityCopy } from "@/i18n/identity";
import { FounderMfaForm } from "./founder-mfa-form";

type Phase = "idle" | "required" | "verified" | "cancelled";

export function useFounderStepUp(trigger: RefObject<HTMLButtonElement | null>) {
  const [phase, setPhase] = useState<Phase>("idle");
  const handleError = useCallback((caught: unknown) => {
    if (!(caught instanceof Error) || caught.message !== "mfa_step_up_required") return false;
    setPhase("required");
    return true;
  }, []);
  const reset = useCallback(() => setPhase("idle"), []);
  const verified = useCallback(() => {
    setPhase("verified");
    trigger.current?.focus();
  }, [trigger]);
  const cancelled = useCallback(() => {
    setPhase("cancelled");
    trigger.current?.focus();
  }, [trigger]);

  return {
    required: phase === "required",
    notice: phase === "verified" || phase === "cancelled" ? phase : null,
    handleError,
    reset,
    verified,
    cancelled,
  } as const;
}

export function FounderStepUp({ locale, errors, csrf, onVerified, onCancel }: {
  locale: keyof typeof founderMfaCopy;
  errors: IdentityCopy["errors"];
  csrf: string;
  onVerified: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="founder-step-up">
      <FounderMfaForm locale={locale} errors={errors} csrf={csrf} onVerified={onVerified} onCancel={onCancel} />
    </div>
  );
}

export function FounderStepUpNotice({ locale, notice }: {
  locale: keyof typeof founderMfaCopy;
  notice: "verified" | "cancelled";
}) {
  const copy = founderMfaCopy[locale];
  return (
    <p className={notice === "verified" ? "form-success" : "form-notice"} role="status">
      {notice === "verified" ? copy.verified : copy.stepUpCancelled}
    </p>
  );
}
