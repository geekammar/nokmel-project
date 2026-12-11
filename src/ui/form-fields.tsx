import type { ReactNode } from "react";

export function TextField({
  name, label, hint, defaultValue, type = "text", required, placeholder, maxLength, dir, autoComplete,
}: {
  name: string;
  label: string;
  hint?: string;
  defaultValue?: string;
  type?: "text" | "number" | "date" | "datetime-local" | "password" | "email";
  required?: boolean;
  placeholder?: string;
  maxLength?: number;
  dir?: "auto" | "ltr" | "rtl";
  autoComplete?: string;
}) {
  return (
    <div className="field">
      <label>
        <span>{label}{required ? <span aria-hidden="true"> *</span> : null}</span>
        <input
          name={name}
        type={type}
        defaultValue={defaultValue}
        required={required}
        placeholder={placeholder}
        maxLength={maxLength}
        dir={dir}
          autoComplete={autoComplete}
        />
      </label>
      {hint ? <p className="form-note">{hint}</p> : null}
    </div>
  );
}

export function TextAreaField({
  name, label, hint, defaultValue, required, maxLength, rows = 3, dir,
}: {
  name: string;
  label: string;
  hint?: string;
  defaultValue?: string;
  required?: boolean;
  maxLength?: number;
  rows?: number;
  dir?: "auto" | "ltr" | "rtl";
}) {
  return (
    <div className="field">
      <label>
        <span>{label}{required ? <span aria-hidden="true"> *</span> : null}</span>
        <textarea
          name={name}
          defaultValue={defaultValue}
          required={required}
          maxLength={maxLength}
          rows={rows}
          dir={dir}
        />
      </label>
      {hint ? <p className="form-note">{hint}</p> : null}
    </div>
  );
}

export function SelectField({
  name, label, hint, defaultValue, value, onChange, required, options, includeEmpty,
}: {
  name: string;
  label: string;
  hint?: string;
  defaultValue?: string;
  value?: string;
  onChange?: (value: string) => void;
  required?: boolean;
  options: readonly { value: string; label: string }[];
  includeEmpty?: string;
}) {
  return (
    <div className="field">
      <label>
        <span>{label}{required ? <span aria-hidden="true"> *</span> : null}</span>
        <select
          name={name}
          defaultValue={value === undefined ? defaultValue ?? "" : undefined}
          value={value}
          onChange={onChange ? (event) => onChange(event.target.value) : undefined}
          required={required}
        >
          {includeEmpty !== undefined ? <option value="">{includeEmpty}</option> : null}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {hint ? <p className="form-note">{hint}</p> : null}
    </div>
  );
}

export function CheckField({
  name, label, hint, value, defaultChecked, required,
}: {
  name: string;
  label: string;
  hint?: string;
  value?: string;
  defaultChecked?: boolean;
  required?: boolean;
}) {
  return (
    <div className="check-field">
      <label>
        <input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} required={required} />
        <span>{label}</span>
      </label>
      {hint ? <p className="form-note">{hint}</p> : null}
    </div>
  );
}

export function FieldGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="merchant-field-group">
      <summary>{title}</summary>
      <div className="merchant-field-grid">{children}</div>
    </details>
  );
}
