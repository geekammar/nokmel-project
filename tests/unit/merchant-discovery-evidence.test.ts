import { expect, test } from "vitest";
import type { ValueObservation } from "../../src/modules/merchant-discovery/contracts";
import { addCalendarDays, cairoDateOf } from "../../src/modules/merchant-discovery/attention";
import { compareValueObservations } from "../../src/modules/merchant-discovery/observations";

function observation(overrides: Partial<ValueObservation> = {}): ValueObservation {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    profileId: "00000000-0000-4000-8000-000000000010",
    storeId: null,
    metric: "order_entry_duration",
    phase: "before",
    numericValue: "12.375",
    unit: "seconds",
    qualitativeText: null,
    periodStart: "2026-01-01",
    periodEnd: "2026-01-07",
    comparisonContext: "Same order-entry task, 100 orders/week",
    limitations: null,
    source: "founder_observed",
    observedAt: "2026-01-08T10:00:00Z",
    createdAt: "2026-01-08T10:00:00Z",
    createdBy: "00000000-0000-4000-8000-000000000020",
    supersedesId: null,
    retractionReason: null,
    ...overrides,
  } as ValueObservation;
}

test("Cairo dates cross midnight independently of UTC and calendar-day arithmetic is stable", () => {
  expect(cairoDateOf(new Date("2026-12-11T21:59:59Z"))).toBe("2026-12-11");
  expect(cairoDateOf(new Date("2026-12-11T22:00:00Z"))).toBe("2026-12-12");
  expect(addCalendarDays("2026-12-30", 3)).toBe("2027-01-02");
  expect(addCalendarDays("2028-02-28", 1)).toBe("2028-02-29");
});

test("comparison uses exact decimal strings, absolute difference first and a positive baseline for percent", () => {
  const baseline = observation();
  const comparison = observation({ id: "00000000-0000-4000-8000-000000000002", phase: "after", numericValue: "15.5" });
  expect(compareValueObservations(baseline, comparison)).toEqual({
    comparable: true,
    metric: "order_entry_duration",
    unit: "seconds",
    baselineId: baseline.id,
    comparisonId: comparison.id,
    baselineValue: "12.375",
    comparisonValue: "15.5",
    absoluteDifference: "3.125",
    signedDifference: "3.125",
    direction: "increase",
    percentageChange: "25.25",
    percentageUnavailableReason: null,
  });

  const lower = observation({ numericValue: "10" });
  expect(compareValueObservations(lower, observation({ phase: "during", numericValue: "7.001" }))).toMatchObject({
    absoluteDifference: "2.999", signedDifference: "-2.999", direction: "decrease", percentageChange: "-29.99",
  });

  const zero = observation({ metric: "lost_orders", numericValue: "0", unit: "count" });
  expect(compareValueObservations(zero, observation({ phase: "after", metric: "lost_orders", numericValue: "7", unit: "count" })))
    .toMatchObject({ absoluteDifference: "7", percentageChange: null, percentageUnavailableReason: "zero_baseline" });
});

test("comparison rejects different metric, unit, task/volume context, period or qualitative evidence", () => {
  const baseline = observation();
  expect(compareValueObservations(baseline, observation({ metric: "order_admin_duration" })))
    .toEqual({ comparable: false, reason: "different_metric" });
  expect(compareValueObservations(baseline, observation({ unit: "count", numericValue: "12" })))
    .toEqual({ comparable: false, reason: "different_unit" });
  expect(compareValueObservations(baseline, observation({ comparisonContext: "Different volume basis" })))
    .toEqual({ comparable: false, reason: "different_comparison_context" });
  expect(compareValueObservations(baseline, observation({ phase: "after", periodStart: "2026-02-01", periodEnd: "2026-02-08" })))
    .toEqual({ comparable: false, reason: "different_period" });
  expect(compareValueObservations(baseline, observation({ phase: "after", periodStart: "2026-02-01", periodEnd: "2026-02-07" })))
    .toMatchObject({ comparable: true });
  expect(compareValueObservations(baseline, baseline)).toEqual({ comparable: false, reason: "invalid_phases" });
  expect(compareValueObservations(baseline, observation({ phase: "after", storeId: baseline.id })))
    .toEqual({ comparable: false, reason: "different_store" });
  const qualitative = observation({ metric: "perceived_value", numericValue: null, unit: null, qualitativeText: "Subjective" });
  expect(compareValueObservations(qualitative, qualitative)).toEqual({ comparable: false, reason: "qualitative_metric" });
  expect(compareValueObservations(baseline, observation({ retractionReason: "Mistake" })))
    .toEqual({ comparable: false, reason: "retracted" });
});
