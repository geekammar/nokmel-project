"use client";

import { useId, useState } from "react";
import type { Locale } from "@/i18n/locale";
import { merchantV2PlatformCopy } from "@/i18n/merchant-v2-platform";
import { MerchantButton } from "../components/button";
import { MerchantIcon } from "../components/icons";
import styles from "./platform.module.css";

export type InstallMode = "unavailable" | "manual" | "ios" | "native" | "installed";

/**
 * M83 (Android) & M84 (iOS/Safari) Merchant V2 install UI.
 * Optional, non-nagging, never fabricates a native button on iOS or fakes
 * installation success before a browser signal (`appinstalled` / `standalone`).
 */
export function MerchantInstallPanelV2({
  locale,
  mode,
  dismissed = false,
  onPromptNative,
}: {
  locale: Locale;
  mode: InstallMode;
  dismissed?: boolean;
  onPromptNative: () => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const helpId = useId();
  const copy = merchantV2PlatformCopy[locale].install;

  if (mode === "installed" || mode === "unavailable") return null;

  if (mode === "native") {
    return (
      <div className={styles.installContainer} data-merchant-v2="m83-install-native">
        <MerchantButton
          type="button"
          variant="secondary"
          fullWidth
          onClick={() => void onPromptNative()}
          data-merchant-v2="install-native-button"
        >
          <MerchantIcon name="install" size={18} />
          <span>{copy.nativeButton}</span>
        </MerchantButton>
        <p className={styles.installHint}>{copy.optionalNote}</p>
      </div>
    );
  }

  const isIos = mode === "ios";
  return (
    <div
      className={styles.installContainer}
      data-merchant-v2={isIos ? "m84-install-ios" : "m83-install-manual"}
    >
      {dismissed ? (
        <p className={styles.installHint} role="status" data-merchant-v2="install-dismissed-note">
          {copy.dismissedNote}
        </p>
      ) : null}
      <MerchantButton
        type="button"
        variant="secondary"
        fullWidth
        aria-expanded={open}
        aria-controls={helpId}
        onClick={() => setOpen((prev) => !prev)}
        data-merchant-v2="install-help-button"
      >
        <MerchantIcon name="install" size={18} />
        <span>{copy.helpButton}</span>
      </MerchantButton>
      <div
        id={helpId}
        hidden={!open}
        className={styles.installHelp}
        data-merchant-v2={isIos ? "m84-ios-steps" : "m83-android-steps"}
      >
        <p className={styles.installHelpTitle}>
          <MerchantIcon name="info" size={16} />
          <span>{isIos ? copy.iosTitle : copy.androidTitle}</span>
        </p>
        <ol className={styles.installSteps}>
          <li>{isIos ? copy.iosStep1 : copy.androidStep1}</li>
          <li>{isIos ? copy.iosStep2 : copy.androidStep2}</li>
        </ol>
        <p className={styles.installHint}>
          {isIos ? copy.iosBrowserHint : copy.androidTelegramHint}
        </p>
        <p className={styles.installHint}>{copy.optionalNote}</p>
      </div>
    </div>
  );
}
