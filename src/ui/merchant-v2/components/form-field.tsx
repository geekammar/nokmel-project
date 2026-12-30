import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { MerchantIcon } from "./icons";
import styles from "./form-field.module.css";

function FieldMeta({
  id,
  hint,
  error,
}: {
  id: string;
  hint?: ReactNode;
  error?: ReactNode;
}) {
  return (
    <>
      {hint && !error ? (
        <p id={`${id}-hint`} className={styles.hint}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className={styles.error} role="alert">
          <MerchantIcon name="error" size={16} />
          <span>{error}</span>
        </p>
      ) : null}
    </>
  );
}

function describedBy(id: string, hint?: ReactNode, error?: ReactNode) {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}

export function MerchantTextField({
  id,
  label,
  hint,
  error,
  className,
  ...inputProps
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "id">) {
  return (
    <div className={[styles.field, className ?? ""].filter(Boolean).join(" ")}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={[styles.control, error ? styles.controlError : ""].filter(Boolean).join(" ")}
        {...inputProps}
      />
      <FieldMeta id={id} hint={hint} error={error} />
    </div>
  );
}

export function MerchantTextAreaField({
  id,
  label,
  hint,
  error,
  className,
  ...textareaProps
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
} & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id">) {
  return (
    <div className={[styles.field, className ?? ""].filter(Boolean).join(" ")}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <textarea
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={[styles.control, error ? styles.controlError : ""].filter(Boolean).join(" ")}
        {...textareaProps}
      />
      <FieldMeta id={id} hint={hint} error={error} />
    </div>
  );
}

export function MerchantSelectField({
  id,
  label,
  hint,
  error,
  className,
  children,
  ...selectProps
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
} & Omit<SelectHTMLAttributes<HTMLSelectElement>, "id">) {
  return (
    <div className={[styles.field, className ?? ""].filter(Boolean).join(" ")}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <select
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={[styles.control, error ? styles.controlError : ""].filter(Boolean).join(" ")}
        {...selectProps}
      >
        {children}
      </select>
      <FieldMeta id={id} hint={hint} error={error} />
    </div>
  );
}
