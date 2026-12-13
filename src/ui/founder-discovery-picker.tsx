"use client";

import { useRef, useState } from "react";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { getJson } from "./api";
import { SelectField } from "./form-fields";
import { useDiscoveryReady } from "./founder-discovery-submit";

export type PickerPage<T> = { items: T[]; nextCursor: string | null };
type Option = { value: string; label: string };

export function useDiscoveryPicker<T>(
  initial: PickerPage<T>,
  endpoint: string,
  context = "",
  revision?: number,
  initialUnavailable = false,
) {
  const [loaded, setLoaded] = useState<{ context: string; page: PickerPage<T> } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef(0);
  const ready = useDiscoveryReady();
  const page = loaded?.context === context ? loaded.page : initial;
  // The initial page is only trustworthy when it came from a successful read.
  // A failed server read must never be presented as a genuine empty result.
  const unavailable = loaded === null && initialUnavailable;

  async function load(query: Record<string, string>) {
    const sequence = ++request.current;
    setPending(true);
    setError(false);
    try {
      const url = `${endpoint}?${new URLSearchParams(query)}`;
      const result = await getJson<PickerPage<T> & { revision?: number }>(url, { timeoutMs: 10_000 });
      if (revision !== undefined && revision !== result.revision) throw new Error("Picker context changed");
      if (sequence !== request.current) return false;
      setLoaded({ context, page: result });
      return true;
    } catch {
      if (sequence === request.current) setError(true);
      return false;
    } finally {
      if (sequence === request.current) setPending(false);
    }
  }

  return { page, load, pending, error, ready, loaded: loaded !== null, unavailable };
}

export function DiscoveryPickerNavigation({
  copy, picker, query = {},
}: {
  copy: MerchantDiscoveryCopy;
  picker: ReturnType<typeof useDiscoveryPicker<unknown>>;
  query?: Record<string, string>;
}) {
  return (
    <div className="actions">
      {picker.page.nextCursor ? (
        <button type="button" className="button button-secondary" disabled={!picker.ready || picker.pending}
          onClick={() => picker.load({ ...query, cursor: picker.page.nextCursor! })}>
          {copy.common.moreChoices}
        </button>
      ) : null}
      <button type="button" className="button button-secondary" disabled={!picker.ready || picker.pending} onClick={() => picker.load(query)}>
        {copy.profile.firstPage}
      </button>
      {picker.error ? <p className="form-error" role="alert">{copy.common.choicesUnavailable}</p> : null}
    </div>
  );
}

export function DiscoveryPickerField({
  name, label, placeholder, options, initialValue, onSelect,
}: {
  name: string;
  label: string;
  placeholder: string;
  options: Option[];
  initialValue?: string;
  onSelect?: () => void;
}) {
  const [selected, setSelected] = useState(() => options.find(({ value }) => value === initialValue));
  const choices = selected && !options.some(({ value }) => value === selected.value)
    ? [selected, ...options]
    : options;
  return (
    <SelectField name={name} label={label} required includeEmpty={placeholder} options={choices}
      value={selected?.value ?? ""} onChange={(value) => {
        setSelected(choices.find((option) => option.value === value));
        onSelect?.();
      }} />
  );
}
