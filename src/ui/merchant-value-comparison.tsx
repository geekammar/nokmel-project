"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { formatExactDecimal, localized, merchantQuery } from "./merchant-discovery-view";
import { formatFounderDateTimeUtc } from "./founder-format";
import { DiscoveryPickerField, DiscoveryPickerNavigation, useDiscoveryPicker, type PickerPage } from "./founder-discovery-picker";
import type { ObservationItem } from "./founder-merchant-value";

export type ObservationChoice = Pick<ObservationItem, "id" | "metric" | "phase" | "numericValue" | "unit" | "observedAt" | "storeId"> & {
  storeName?: string | null;
};

export type ComparisonResult =
  | {
    comparable: true;
    metric: string;
    unit: "seconds" | "count";
    baselineId: string;
    comparisonId: string;
    baselineValue: string;
    comparisonValue: string;
    absoluteDifference: string;
    signedDifference: string;
    direction: "increase" | "decrease" | "unchanged";
    percentageChange: string | null;
    percentageUnavailableReason: "zero_baseline" | null;
  }
  | { comparable: false; reason: string };

export function MerchantValueComparison({
  locale, profileId, copy, action, baseline, against, initial, selected, result, hidden,
}: {
  locale: "en" | "ar";
  profileId: string;
  copy: MerchantDiscoveryCopy;
  action: string;
  baseline: string;
  against: string;
  initial: PickerPage<ObservationChoice>;
  selected: ObservationChoice[];
  result: ComparisonResult | null;
  hidden: Record<string, string | undefined>;
}) {
  const router = useRouter();
  const picker = useDiscoveryPicker(initial, `/api/admin/merchants/${profileId}/observations`);
  const choices = [...picker.page.items, ...selected.filter(({ id }) => !picker.page.items.some((item) => item.id === id))];
  const options = choices.map((row) => ({
    value: row.id,
    phase: row.phase,
    label: `${localized(copy.status.metric, row.metric)} · ${localized(copy.status.phase, row.phase)} · ${formatExactDecimal(row.numericValue ?? "")} ${localized(copy.status.unit, row.unit) ?? ""} · ${formatFounderDateTimeUtc(locale, row.observedAt)} · ${row.storeId
      ? `${copy.notes.storeAtTime}: ${row.storeName ?? copy.common.unknown}`
      : copy.common.profileOnly}`,
  }));
  const unit = result?.comparable ? copy.status.unit[result.unit] : "";

  function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    router.push(`${action}?${merchantQuery({
      ...hidden, compareBaseline: String(data.get("compareBaseline")), compareAgainst: String(data.get("compareAgainst")),
    })}`, { scroll: false });
  }

  return (
    <section className="panel" aria-labelledby="merchant-value-comparison">
      <h2 id="merchant-value-comparison">{copy.value.comparisonTitle}</h2>
      <p className="muted">{copy.value.comparisonDescription}</p>
      {options.length === 0 ? <p className="form-note">{copy.value.noEligible}</p> : (
        <form className="merchant-comparison-form" method="get" action={action} onSubmit={compare}>
          {Object.entries(hidden).map(([name, value]) => value ? <input key={name} type="hidden" name={name} value={value} /> : null)}
          <DiscoveryPickerField key={`baseline:${baseline}`} name="compareBaseline" label={copy.value.baseline}
            placeholder={copy.value.chooseObservations} initialValue={baseline} options={options.filter(({ phase }) => phase === "before")} />
          <DiscoveryPickerField key={`against:${against}`} name="compareAgainst" label={copy.value.against}
            placeholder={copy.value.chooseObservations} initialValue={against} options={options.filter(({ phase }) => phase !== "before")} />
          <button className="button button-small" type="submit" disabled={!picker.ready}>{copy.value.compare}</button>
        </form>
      )}
      {initial.nextCursor || picker.page.nextCursor ? <DiscoveryPickerNavigation copy={copy} picker={picker} /> : null}

      {result ? (
        result.comparable ? (
          <div className="merchant-comparison-result" aria-live="polite">
            <h3>{copy.value.resultTitle}</h3>
            <dl className="console-facts">
              <div><dt>{copy.value.baselineValue}</dt><dd className="numeric" dir="ltr">{formatExactDecimal(result.baselineValue)} {unit}</dd></div>
              <div><dt>{copy.value.comparisonValue}</dt><dd className="numeric" dir="ltr">{formatExactDecimal(result.comparisonValue)} {unit}</dd></div>
              <div><dt>{copy.value.absoluteDifference}</dt><dd className="numeric" dir="ltr">{formatExactDecimal(result.absoluteDifference)} {unit}</dd></div>
              <div><dt>{copy.value.signedDifference}</dt><dd className="numeric" dir="ltr">{formatExactDecimal(result.signedDifference)} {unit}</dd></div>
              <div><dt>{copy.value.direction}</dt><dd>{copy.status.comparison[result.direction]}</dd></div>
              <div>
                <dt>{copy.value.percentage}</dt>
                <dd className="numeric" dir="ltr">
                  {result.percentageChange === null
                    ? copy.value.zeroBaseline
                    : `${formatExactDecimal(result.percentageChange)}%`}
                </dd>
              </div>
            </dl>
            {result.percentageUnavailableReason === "zero_baseline" ? (
              <p className="form-note">{copy.value.zeroBaseline}</p>
            ) : null}
          </div>
        ) : (
          <div className="merchant-comparison-result" role="status">
            <h3>{copy.value.incomparable}</h3>
            <p className="form-notice">
              {(copy.status.comparison as Record<string, string>)[result.reason] ?? result.reason}
            </p>
          </div>
        )
      ) : null}
    </section>
  );
}
