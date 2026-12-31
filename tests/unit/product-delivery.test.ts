import { describe, expect, it } from "vitest";
import { parseProductDelivery } from "../../src/modules/catalog/product-delivery-validation";
import { DELIVERY_FILE_MAX_BYTES } from "../../src/shared/product-delivery";

const base = { enabled: true, expectedRevision: 0, message: "Access your course", fileAction: "keep" };
const pdf = Buffer.from("%PDF-1.7\nfixture").toString("base64");

describe("private product delivery content", () => {
  it("accepts a message alone, with optional link or PDF", () => {
    expect(parseProductDelivery(base)).toMatchObject({ message: "Access your course", url: null, file: null });
    expect(parseProductDelivery({ ...base, url: "https://example.test/course" })).toMatchObject({ url: "https://example.test/course" });
    expect(parseProductDelivery({ ...base, fileAction: "replace", fileName: "course.pdf", fileBase64: pdf })).toMatchObject({ file: { fileName: "course.pdf", fileBytes: Buffer.from(pdf, "base64") } });
    expect(parseProductDelivery({ ...base, fileAction: "remove" })).toMatchObject({ fileAction: "remove", file: null });
  });
  it("requires the message only while digital mode is enabled", () => {
    expect(() => parseProductDelivery({ ...base, message: "  " })).toThrow();
    expect(parseProductDelivery({ enabled: false, expectedRevision: 1 })).toEqual({ enabled: false, expectedRevision: 1 });
  });
  it.each(["http://example.test", "javascript:alert(1)", "https://user:pass@example.test", "https://example.test/\nsecret"])("rejects unsafe URL %s", (url) => {
    expect(() => parseProductDelivery({ ...base, url })).toThrow();
  });
  it.each(["../file.pdf", "file.exe", "file\u202e.pdf"])("rejects unsafe file name %s", (fileName) => {
    expect(() => parseProductDelivery({ ...base, fileAction: "replace", fileName, fileBase64: pdf })).toThrow();
  });
  it("rejects non-PDF, noncanonical base64 and oversized files", () => {
    for (const fileBase64 of [Buffer.from("fake").toString("base64"), pdf + "!", Buffer.alloc(DELIVERY_FILE_MAX_BYTES + 1).toString("base64")]) {
      expect(() => parseProductDelivery({ ...base, fileAction: "replace", fileName: "file.pdf", fileBase64 })).toThrow();
    }
  });
});
