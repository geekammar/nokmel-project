"use client";

import { androidCreationHref } from "@/ui/telegram-bot-link";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import type { DirectCreationCopy } from "@/i18n/direct-creation";
import {
  buildDirectCreationLink,
  isValidDirectCreationUsername,
  type DirectCreationPurpose,
} from "@/shared/direct-creation";
import { StateMessage } from "./state-message";

export function DirectCreationForm({
  suggestedName,
  suggestedUsername,
  managerUsername,
  purpose,
  currentPathHref,
  copy,
}: {
  suggestedName: string;
  suggestedUsername: string;
  managerUsername: string;
  purpose: DirectCreationPurpose;
  currentPathHref: string;
  copy: DirectCreationCopy;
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
    // The new window is intentionally blank of an opener. window.open is used
    // (rather than a hidden anchor) so the experiment can count one real tap
    // and offer a visible fallback when the client blocks the new window.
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
    <section className="panel" aria-labelledby="direct-creation-title">
      <div className="section-heading">
        <p><span className="home-step-optional-badge">{copy.experiment}</span></p>
        <h2 id="direct-creation-title">{copy.formTitle}</h2>
      </div>

      <dl className="detail-list">
        <div>
          <dt>{copy.purposeLabel}</dt>
          <dd>{purpose === "storefront" ? copy.purposeStorefront : copy.purposeMerchant}</dd>
        </div>
        <div>
          <dt>{copy.nameLabel}</dt>
          <dd>{suggestedName}</dd>
          <dd className="muted">{copy.nameHint}</dd>
        </div>
        <div>
          <dt>{copy.managerLabel}</dt>
          <dd dir="ltr">@{managerUsername}</dd>
        </div>
      </dl>

      <form className="form-card form-card-flat" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="direct-bot-username">{copy.usernameLabel}</label>
          <input
            id="direct-bot-username"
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
          <p id={`${errorId}-hint`} className="form-note">{copy.usernameHint}</p>
          {touched && !valid ? (
            <p id={`${errorId}-error`} className="form-error" role="alert">
              {copy.usernameError}
            </p>
          ) : null}
        </div>

        <button className="button" type="submit" disabled={!valid} data-direct-link={link ?? ""}>
          {copy.create}
        </button>
        <p className="form-note">{copy.openingNote}</p>
        <p className="form-note">{copy.payloadNote}</p>
      </form>

      {popupBlocked && link ? (
        <StateMessage kind="warning">
          {copy.popupBlocked}{" "}
          <a href={link} target="_blank" rel="noreferrer">
            {copy.directLink}
          </a>
        </StateMessage>
      ) : null}

      <div className="link-panel">
        <h3>{copy.fallbackTitle}</h3>
        <p className="form-note">{copy.fallbackNote}</p>
        <p>
          <Link className="text-link" href={currentPathHref}>
            {copy.currentPath}
          </Link>
        </p>
      </div>

      <p className="form-note">{copy.noAttempt}</p>
    </section>
  );
}
