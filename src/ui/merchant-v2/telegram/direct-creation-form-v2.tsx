"use client";

import { androidCreationHref } from "@/ui/telegram-bot-link";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import type { DirectCreationCopy } from "@/i18n/direct-creation";
import type { MerchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import {
  buildDirectCreationLink,
  isValidDirectCreationUsername,
  type DirectCreationPurpose,
} from "@/shared/direct-creation";
import { MerchantIcon, MerchantNotice, MerchantStatusBadge } from "../index";
import styles from "./telegram.module.css";

/**
 * M78 — Closed TG-01 Direct Creation Experiment form.
 * Reuses buildDirectCreationLink / isValidDirectCreationUsername verbatim.
 * Never creates a managed-bot attempt, never asks for a bot token, never sends API requests.
 */
export function DirectCreationFormV2({
  suggestedName,
  suggestedUsername,
  managerUsername,
  purpose,
  currentPathHref,
  copy,
  v2Copy,
}: {
  suggestedName: string;
  suggestedUsername: string;
  managerUsername: string;
  purpose: DirectCreationPurpose;
  currentPathHref: string;
  copy: DirectCreationCopy;
  v2Copy: MerchantV2TelegramCopy;
}) {
  const [username, setUsername] = useState(suggestedUsername);
  const [touched, setTouched] = useState(false);
  const [popupBlocked, setPopupBlocked] = useState(false);
  const errorId = useId();
  const valid = isValidDirectCreationUsername(username);
  const link = buildDirectCreationLink({
    managerUsername,
    username,
    name: suggestedName,
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched(true);
    if (!valid || !link) return;
    const android = androidCreationHref(link);
    if (android) {
      window.location.assign(android);
      return;
    }
    const opened = window.open("about:blank", "_blank");
    if (opened) {
      opened.opener = null;
      opened.location.replace(link);
      setPopupBlocked(false);
    } else {
      setPopupBlocked(true);
    }
  }

  return (
    <section
      className={`panel ${styles.panel}`}
      aria-labelledby="direct-creation-title"
      data-merchant-v2="m78-direct-creation-form"
    >
      <div className={styles.stateStack}>
        <div>
          <MerchantStatusBadge tone="warning" icon="warning" className={`home-step-optional-badge ${styles.badgeIsolate}`}>
            {copy.experiment}
          </MerchantStatusBadge>
        </div>
        <h2 id="direct-creation-title" className={styles.panelTitle}>
          {copy.formTitle}
        </h2>
      </div>

      <dl className={`detail-list ${styles.detailList}`}>
        <div className={styles.detailItem}>
          <dt className={styles.detailTerm}>{copy.purposeLabel}</dt>
          <dd className={styles.detailValue}>
            {purpose === "storefront" ? copy.purposeStorefront : copy.purposeMerchant}
          </dd>
        </div>
        <div className={styles.detailItem}>
          <dt className={styles.detailTerm}>{copy.nameLabel}</dt>
          <dd className={styles.detailValue}>{suggestedName}</dd>
          <dd className={`muted ${styles.mutedText}`}>{copy.nameHint}</dd>
        </div>
        <div className={styles.detailItem}>
          <dt className={styles.detailTerm}>{copy.managerLabel}</dt>
          <dd className={styles.detailValue} dir="ltr">
            @{managerUsername}
          </dd>
        </div>
      </dl>

      <form className={`form-card form-card-flat ${styles.formBlock}`} onSubmit={submit} noValidate>
        <div className={`field ${styles.field}`}>
          <label className={styles.fieldLabel} htmlFor="direct-bot-username">
            {copy.usernameLabel}
          </label>
          <input
            id="direct-bot-username"
            className={styles.input}
            dir="ltr"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={32}
            value={username}
            aria-invalid={touched && !valid}
            aria-describedby={`${errorId}-hint${touched && !valid ? ` ${errorId}-error` : ""}`}
            onChange={(event) => {
              setUsername(event.target.value);
              setPopupBlocked(false);
            }}
            onBlur={() => setTouched(true)}
          />
          <p id={`${errorId}-hint`} className={`form-note ${styles.fieldHint}`}>
            {copy.usernameHint}
          </p>
          {touched && !valid ? (
            <p id={`${errorId}-error`} className={`form-error ${styles.fieldError}`} role="alert">
              {copy.usernameError}
            </p>
          ) : null}
        </div>

        <div className={styles.actionRow}>
          <button
            className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
            type="submit"
            disabled={!valid}
            data-direct-link={link ?? ""}
          >
            <MerchantIcon name="externalLink" size={16} />
            <span>{copy.create}</span>
          </button>
        </div>
        <p className={`form-note ${styles.mutedText}`}>{copy.openingNote}</p>
        <p className={`form-note ${styles.mutedText}`}>{copy.payloadNote}</p>
      </form>

      {popupBlocked && link ? (
        <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
          {copy.popupBlocked}{" "}
          <a className={styles.inlineLink} href={link} target="_blank" rel="noreferrer">
            {copy.directLink}
          </a>
        </MerchantNotice>
      ) : null}

      <div className={`link-panel ${styles.shareBox}`}>
        <h3 className={styles.panelSubTitle}>{copy.fallbackTitle}</h3>
        <p className={`form-note ${styles.mutedText}`}>{copy.fallbackNote}</p>
        <div>
          <Link className={`text-link ${styles.inlineLink}`} href={currentPathHref}>
            <MerchantIcon name={v2Copy.closeLabel === "إغلاق" ? "chevronStart" : "chevronEnd"} size={16} />
            <span>{copy.currentPath}</span>
          </Link>
        </div>
      </div>

      <p className={`form-note ${styles.mutedText}`}>{copy.noAttempt}</p>
    </section>
  );
}
