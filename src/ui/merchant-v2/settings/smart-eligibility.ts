import type { MerchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";

export type StorefrontMode = "classic" | "smart";

export type SmartStorefrontEligibility = {
  botLinked: boolean;
  inPilot: boolean;
  recoveryReady: boolean;
  richEligible: boolean;
  widgetEligible: boolean;
  richFlagEnabled: boolean;
  widgetFlagEnabled: boolean;
  /** False when recoveryReady could not be confirmed from the server read. */
  readinessKnown: boolean;
};

export type SmartBadgeTone = "neutral" | "info" | "success" | "warning";

export type SmartPresentationState = {
  savedMode: StorefrontMode;
  draftMode: StorefrontMode;
  hasUnsavedChange: boolean;
  badgeTone: SmartBadgeTone;
  badgeLabel: string;
  reasonText: string;
  draftEffectText: string | null;
  showBuyerClassicNote: boolean;
};

/**
 * Pure presentation helper for M51 (Classic / Smart Storefront).
 * Keeps saved preference, unsaved draft preference, current operational
 * eligibility, and expected post-save effect strictly separated.
 *
 * Eligibility booleans (`richEligible`, `widgetEligible`) are computed on the
 * server by the canonical `storefrontPresentation(...)` function.
 */
export function resolveSmartPresentationState(
  savedMode: StorefrontMode,
  draftMode: StorefrontMode,
  eligibility: SmartStorefrontEligibility,
  v2Copy: MerchantV2SettingsCopy,
): SmartPresentationState {
  const hasUnsavedChange = draftMode !== savedMode;

  const canRich = eligibility.readinessKnown && eligibility.richEligible;
  const canWidget = eligibility.readinessKnown && eligibility.widgetEligible;
  const anySmartEligible = canRich || canWidget;

  function fallbackReason(): string {
    if (!eligibility.readinessKnown) return v2Copy.smartReasonUnverified;
    if (!eligibility.botLinked) return v2Copy.smartReasonNoBot;
    if (!eligibility.inPilot) return v2Copy.smartReasonNotInPilot;
    if (!eligibility.recoveryReady) return v2Copy.smartReasonRecoveryNotReady;
    if (!eligibility.richFlagEnabled && !eligibility.widgetFlagEnabled) return v2Copy.smartReasonFlagsOff;
    return v2Copy.smartReasonFlagsOff;
  }

  let badgeTone: SmartBadgeTone;
  let badgeLabel: string;
  let reasonText: string;
  let showBuyerClassicNote = false;

  if (savedMode === "classic") {
    badgeTone = "neutral";
    badgeLabel = v2Copy.smartBadgeClassic;
    reasonText = v2Copy.smartReasonClassicActive;
  } else if (!eligibility.readinessKnown) {
    badgeTone = "warning";
    badgeLabel = v2Copy.smartBadgeUnverified;
    reasonText = v2Copy.smartReasonUnverified;
  } else if (canRich && canWidget) {
    badgeTone = "success";
    badgeLabel = v2Copy.smartBadgeEligible;
    reasonText = v2Copy.smartReasonBothEligible;
    showBuyerClassicNote = true;
  } else if (canRich) {
    badgeTone = "info";
    badgeLabel = v2Copy.smartBadgeRichOnly;
    reasonText = v2Copy.smartReasonRichOnly;
    showBuyerClassicNote = true;
  } else if (canWidget) {
    badgeTone = "info";
    badgeLabel = v2Copy.smartBadgeWidgetOnly;
    reasonText = v2Copy.smartReasonWidgetOnly;
    showBuyerClassicNote = true;
  } else {
    badgeTone = "warning";
    badgeLabel = v2Copy.smartBadgeClassic;
    reasonText = fallbackReason();
  }

  let draftEffectText: string | null = null;
  if (hasUnsavedChange) {
    if (draftMode === "classic") {
      draftEffectText = v2Copy.smartDraftEffectClassic;
    } else if (!eligibility.readinessKnown) {
      draftEffectText = v2Copy.smartDraftEffectUnverified;
    } else if (canRich && canWidget) {
      draftEffectText = v2Copy.smartDraftEffectEligible;
      showBuyerClassicNote = true;
    } else if (canRich) {
      draftEffectText = v2Copy.smartDraftEffectRichOnly;
      showBuyerClassicNote = true;
    } else if (canWidget) {
      draftEffectText = v2Copy.smartDraftEffectWidgetOnly;
      showBuyerClassicNote = true;
    } else {
      draftEffectText = v2Copy.smartDraftEffectFallback;
    }
  }

  return {
    savedMode,
    draftMode,
    hasUnsavedChange,
    badgeTone,
    badgeLabel,
    reasonText,
    draftEffectText,
    showBuyerClassicNote,
  };
}

/**
 * Classifies cover upload errors into definite (must fix file/permission/policy)
 * vs uncertain (may have committed or never reached server — safe to retry with
 * the exact same File + operationKey).
 */
export function classifyCoverUploadError(errorCode: string, previouslyUncertain = false): "definite" | "uncertain" {
  if (errorCode === "network" || errorCode === "internal") return "uncertain";
  if (errorCode === "offline_before_send" && previouslyUncertain) return "uncertain";
  return "definite";
}
