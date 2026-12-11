import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { formatExactDecimal } from "./merchant-discovery-view";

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
  copy, action, baseline, against, options, result, hidden,
}: {
  copy: MerchantDiscoveryCopy;
  action: string;
  baseline: string;
  against: string;
  options: Array<{ id: string; label: string }>;
  result: ComparisonResult | null;
  hidden: Record<string, string | undefined>;
}) {
  const unit = result?.comparable ? copy.status.unit[result.unit] : "";
  return (
    <section className="panel" aria-labelledby="merchant-value-comparison">
      <h2 id="merchant-value-comparison">{copy.value.comparisonTitle}</h2>
      <p className="muted">{copy.value.comparisonDescription}</p>
      {options.length === 0 ? <p className="form-note">{copy.value.noEligible}</p> : (
        <form className="merchant-comparison-form" method="get" action={action}>
          {Object.entries(hidden).map(([name, value]) => value ? <input key={name} type="hidden" name={name} value={value} /> : null)}
          <div className="field">
            <label htmlFor="compare-baseline">{copy.value.baseline}</label>
            <select id="compare-baseline" name="compareBaseline" defaultValue={baseline} required>
              <option value="">{copy.value.chooseObservations}</option>
              {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="compare-against">{copy.value.against}</label>
            <select id="compare-against" name="compareAgainst" defaultValue={against} required>
              <option value="">{copy.value.chooseObservations}</option>
              {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </div>
          <button className="button button-small" type="submit">{copy.value.compare}</button>
        </form>
      )}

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
