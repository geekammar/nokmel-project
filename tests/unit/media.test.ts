import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  assertMediaUpload,
  detectContentType,
  mediaUploadsEnabled,
} from "../../src/modules/media";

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
});
