import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import {
  assertMediaUpload,
  detectContentType,
  mediaUploadsEnabled,
  usesScopedMediaPolicy,
} from "../../src/modules/media";
import { assertProductImageDimensions } from "../../src/modules/media/product-image-dimensions";

afterEach(() => vi.unstubAllEnvs());

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP = Buffer.concat([
  Buffer.from("RIFF", "ascii"),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from("WEBP", "ascii"),
  Buffer.from([0x56, 0x50, 0x38, 0x20]),
]);

function expectError(fn: () => unknown, match: Record<string, unknown>) {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toMatchObject(match);
}

const previousMode = process.env.MEDIA_UPLOAD_MODE;
const previousApproval = process.env.MEDIA_STAGING_APPROVED;

beforeAll(() => {
  process.env.MEDIA_UPLOAD_MODE = "database-staging";
  process.env.MEDIA_STAGING_APPROVED = "true";
});

afterAll(() => {
  process.env.MEDIA_UPLOAD_MODE = previousMode;
  process.env.MEDIA_STAGING_APPROVED = previousApproval;
});

describe("media contracts", () => {
  test("detects only the supported image byte signatures", () => {
    expect(detectContentType(PNG)).toBe("image/png");
    expect(detectContentType(JPEG)).toBe("image/jpeg");
    expect(detectContentType(WEBP)).toBe("image/webp");
    expect(detectContentType(Buffer.from("<svg></svg>"))).toBeNull();
    expect(detectContentType(Buffer.from("GIF89a"))).toBeNull();
  });

  test("declared type must match the bytes and filenames stay bounded", () => {
    const parsed = assertMediaUpload({
      contentType: "image/png",
      filename: "cover.png",
      dataBase64: PNG.toString("base64"),
    });
    expect(parsed.contentType).toBe("image/png");
    expect(parsed.bytes.equals(PNG)).toBe(true);

    expectError(
      () =>
        assertMediaUpload({
          contentType: "image/jpeg",
          filename: "cover.jpg",
          dataBase64: PNG.toString("base64"),
        }),
      { code: "media_invalid", field: "file" },
    );

    expectError(
      () =>
        assertMediaUpload({
          contentType: "image/png",
          filename: "x".repeat(121),
          dataBase64: PNG.toString("base64"),
        }),
      { code: "invalid_input", field: "filename" },
    );

    expectError(
      () =>
        assertMediaUpload({
          contentType: "image/png",
          filename: "cover.png",
          dataBase64: "not base64",
        }),
      { code: "media_invalid", field: "file" },
    );
  });

  test("upload activation requires both the staging mode and explicit approval", () => {
    expect(mediaUploadsEnabled()).toBe(true);
    process.env.MEDIA_STAGING_APPROVED = "false";
    expect(mediaUploadsEnabled()).toBe(false);
    process.env.MEDIA_STAGING_APPROVED = "true";
    process.env.MEDIA_UPLOAD_MODE = "live";
    expect(mediaUploadsEnabled()).toBe(false);
  });

  test("protected Staging allows exactly the configured synthetic store and requires every approval", () => {
    const target = "12345678-abcd-4000-8000-123456789abc";
    const other = "12345678-abcd-4000-8000-123456789abd";
    vi.stubEnv("MEDIA_UPLOAD_MODE", "database-staging");
    vi.stubEnv("MEDIA_STAGING_APPROVED", "true");
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
    vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
    for (const invalid of [undefined, "", "*", "all", `${target},${other}`, ` ${target}`]) {
      vi.stubEnv("NOKMEL_STAGING_MEDIA_STORE_ID", invalid);
      expect(mediaUploadsEnabled(target)).toBe(false);
      expect(mediaUploadsEnabled(other)).toBe(false);
    }
    vi.stubEnv("NOKMEL_STAGING_MEDIA_STORE_ID", target.toUpperCase());
    expect(mediaUploadsEnabled(target)).toBe(true);
    expect(mediaUploadsEnabled(other)).toBe(false);
    expect(mediaUploadsEnabled()).toBe(false);
    vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "false");
    expect(mediaUploadsEnabled(target)).toBe(false);
    vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
    vi.stubEnv("MEDIA_STAGING_APPROVED", "false");
    expect(mediaUploadsEnabled(target)).toBe(false);
    vi.stubEnv("MEDIA_STAGING_APPROVED", "true");
    vi.stubEnv("MEDIA_UPLOAD_MODE", "live");
    expect(mediaUploadsEnabled(target)).toBe(false);
    vi.stubEnv("MEDIA_UPLOAD_MODE", "database-staging");
    for (const unrelatedDeployment of [undefined, "production", "stagin"]) {
      vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", unrelatedDeployment);
      expect(mediaUploadsEnabled(target)).toBe(false);
      expect(mediaUploadsEnabled(other)).toBe(false);
    }
    vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "false");
    expect(mediaUploadsEnabled(target)).toBe(false);
    vi.stubEnv("NOKMEL_STAGING_MEDIA_STORE_ID", undefined);
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
    // Production must never inherit the legacy test-only permission.
    expect(mediaUploadsEnabled(other)).toBe(false);
    expect(usesScopedMediaPolicy()).toBe(true);
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", undefined);
    expect(usesScopedMediaPolicy()).toBe(false);
    expect(mediaUploadsEnabled(other)).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RENDER_SERVICE_ID", "srv-unlabelled");
    expect(usesScopedMediaPolicy()).toBe(true);
    expect(mediaUploadsEnabled(other)).toBe(false);
  });

  test("production pilot requires explicit isolated Render identity and one to three unique stores", () => {
    const target = "12345678-abcd-4000-8000-123456789abc";
    const second = "12345678-abcd-4000-8000-123456789abd";
    const third = "12345678-abcd-4000-8000-123456789abe";
    const other = "12345678-abcd-4000-8000-123456789abf";
    const approved = {
      NODE_ENV: "production",
      NOKMEL_DEPLOYMENT_ENV: "production",
      NOKMEL_STAGING_ACCESS_ENABLED: "false",
      NOKMEL_STAGING_MEDIA_STORE_ID: undefined,
      NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: undefined,
      MEDIA_STAGING_APPROVED: "false",
      MEDIA_UPLOAD_MODE: "database-production-pilot",
      MEDIA_PRODUCTION_PILOT_APPROVED: "true",
      RENDER_SERVICE_ID: "srv-pilot123",
      NOKMEL_PRODUCTION_MEDIA_SERVICE_ID: "srv-pilot123",
      NOKMEL_PRODUCTION_MEDIA_STORE_IDS: [target, second, third].join(","),
    };
    for (const [key, value] of Object.entries(approved)) vi.stubEnv(key, value);
    for (const id of [target, second, third, target.toUpperCase()]) expect(mediaUploadsEnabled(id)).toBe(true);
    expect(mediaUploadsEnabled(other)).toBe(false);
    expect(mediaUploadsEnabled()).toBe(false);
    for (const [key, value] of [
      ["NODE_ENV", "test"],
      ["NOKMEL_DEPLOYMENT_ENV", "staging"],
      ["NOKMEL_STAGING_ACCESS_ENABLED", "true"],
      ["NOKMEL_STAGING_ACCESS_ENABLED", undefined],
      ["NOKMEL_STAGING_MEDIA_STORE_ID", target],
      ["NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID", "srv-stage"],
      ["NOKMEL_STAGING_BROWSER_ACCESS", "app-auth"],
      ["NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true"],
      ["NOKMEL_STAGING_OPTIONAL_DELIVERY_AREA", "true"],
      ["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "direct-test"],
      ["APP_ORIGIN", "https://nokmel-rnd02c-staging.onrender.com"],
      ["MEDIA_STAGING_APPROVED", "true"],
      ["MEDIA_PRODUCTION_PILOT_APPROVED", "false"],
      ["RENDER_SERVICE_ID", undefined],
      ["NOKMEL_PRODUCTION_MEDIA_SERVICE_ID", "srv-another"],
      ["NOKMEL_PRODUCTION_MEDIA_STORE_IDS", "*"],
      ["NOKMEL_PRODUCTION_MEDIA_STORE_IDS", ""],
      ["NOKMEL_PRODUCTION_MEDIA_STORE_IDS", target + "," + target.toUpperCase()],
      ["NOKMEL_PRODUCTION_MEDIA_STORE_IDS", [target, second, third, other].join(",")],
    ] as const) {
      vi.stubEnv(key, value);
      expect(mediaUploadsEnabled(target)).toBe(false);
      vi.stubEnv(key, approved[key as keyof typeof approved]);
    }
    vi.stubEnv("RENDER_SERVICE_ID", "srv-dcj6akuc6qcc73af6skg");
    vi.stubEnv("NOKMEL_PRODUCTION_MEDIA_SERVICE_ID", "srv-dcj6akuc6qcc73af6skg");
    expect(mediaUploadsEnabled(target)).toBe(false);
    vi.stubEnv("MEDIA_UPLOAD_MODE", "database-staging");
    vi.stubEnv("MEDIA_STAGING_APPROVED", "true");
    expect(mediaUploadsEnabled(target)).toBe(false);
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", undefined);
    expect(mediaUploadsEnabled(target)).toBe(false);
  });

  test("product uploads read dimensions from all supported image headers", () => {
    const jpeg = Buffer.from("ffd8ffe00004abcdffc0000b080bb80fa001011100", "hex");
    const webpLossy = Buffer.from("524946461600000057454250565038200a0000001000009d012a4000c000", "hex");
    const webpLossless = Buffer.from("5249464612000000574542505650384c050000002f0001010000", "hex");
    const webpExtended = Buffer.from("524946461600000057454250565038580a00000000000000800000010000", "hex");
    expect(() => assertProductImageDimensions(PNG, "image/png")).not.toThrow();
    expect(() => assertProductImageDimensions(jpeg, "image/jpeg")).not.toThrow();
    for (const webp of [webpLossy, webpLossless, webpExtended]) {
      expect(() => assertProductImageDimensions(webp, "image/webp")).not.toThrow();
    }

    expectError(() => assertProductImageDimensions(JPEG, "image/jpeg"), { code: "media_invalid", field: "file" });
    expectError(() => assertProductImageDimensions(WEBP, "image/webp"), { code: "media_invalid", field: "file" });
    const tooWide = Buffer.from(PNG);
    tooWide.writeUInt32BE(8193, 16);
    expectError(() => assertProductImageDimensions(tooWide, "image/png"), { code: "media_invalid", field: "file" });
    const tooManyPixels = Buffer.from(jpeg);
    tooManyPixels.writeUInt16BE(8192, 15);
    expectError(() => assertProductImageDimensions(tooManyPixels, "image/jpeg"), { code: "media_invalid", field: "file" });
    const zeroHeight = Buffer.from(PNG);
    zeroHeight.writeUInt32BE(0, 20);
    expectError(() => assertProductImageDimensions(zeroHeight, "image/png"), { code: "media_invalid", field: "file" });
  });
});
