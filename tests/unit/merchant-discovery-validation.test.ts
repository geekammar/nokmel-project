import { expect, test } from "vitest";
import {
  discoveryDate, discoveryInstant, discoveryMeasurement, discoveryReference, parseProfileFields,
} from "../../src/modules/merchant-discovery/validation";

test("profile validation keeps zero, null and omission distinct and rejects extra fields", () => {
  expect(parseProfileFields({ displayName: " <b>Label</b> ", teamSize: 0, weeklyOrdersMin: null }))
    .toMatchObject({ displayName: "<b>Label</b>", teamSize: 0, weeklyOrdersMin: null, weeklyOrdersMax: undefined });
  expect(() => parseProfileFields({ storeId: "not a profile field" })).toThrow("invalid_input");
  expect(() => parseProfileFields({ otherChannels: ["web_store", "web_store"] })).toThrow("invalid_input");
  expect(() => parseProfileFields({ teamSize: Infinity })).toThrow("invalid_input");
  expect(() => parseProfileFields({ displayName: "invalid\u0000" })).toThrow("invalid_input");
});

test("business label is bounded and pilot type describes commercial terms only", () => {
  expect(parseProfileFields({ displayName: "Label", businessName: "  Business  ", pilotType: "free" }))
    .toMatchObject({ displayName: "Label", businessName: "Business", pilotType: "free" });
  expect(parseProfileFields({ businessName: null, pilotType: null })).toMatchObject({ businessName: null, pilotType: null });
  for (const pilotType of ["paid", "other"]) expect(parseProfileFields({ pilotType }).pilotType).toBe(pilotType);
  for (const pilotType of ["assisted", "independent", "unknown"]) {
    expect(() => parseProfileFields({ pilotType })).toThrow("invalid_input");
  }
  expect(() => parseProfileFields({ businessName: "x".repeat(161) })).toThrow("invalid_input");
});

test("evidence dates, exact decimals and inert references reject ambiguous values", () => {
  expect(discoveryDate("2028-02-29", "date")).toBe("2028-02-29");
  expect(discoveryInstant("2028-02-29T01:02:03.123456Z", "date")).toBe("2028-02-29T01:02:03.123456Z");
  expect(() => discoveryInstant("2028-02-29T24:00:00Z", "date")).toThrow("invalid_input");
  expect(() => discoveryDate("2027-02-29", "date")).toThrow("invalid_input");
  expect(discoveryMeasurement("0.000", "seconds")).toBe("0");
  expect(discoveryMeasurement("12.350", "seconds")).toBe("12.35");
  for (const value of [0, -1, "NaN", "Infinity", "1e2", "-1", "0.0001", "999999999.001"]) {
    expect(() => discoveryMeasurement(value, "seconds")).toThrow("invalid_input");
  }
  expect(() => discoveryMeasurement("1.0", "count")).toThrow("invalid_input");
  expect(discoveryReference("Interview 3")).toBe("Interview 3");
  expect(() => discoveryReference("https://example.test")).toThrow("invalid_input");
});
