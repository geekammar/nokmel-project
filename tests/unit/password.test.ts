import { expect, test } from "vitest";
import {
  hashPassword,
  verifyAgainstDummyPassword,
  verifyPassword,
} from "../../src/modules/identity/password";

test("passwords are hashed with Argon2id and verified without storing the input", async () => {
  const password = "correct horse battery staple";
  const hash = await hashPassword(password);
  expect(hash.startsWith("$argon2id$")).toBe(true);
  expect(hash).not.toContain(password);
  expect(await verifyPassword(hash, password)).toBe(true);
  expect(await verifyPassword(hash, "incorrect horse battery staple")).toBe(false);
  expect(await verifyAgainstDummyPassword(password)).toBe(false);
});

test("password input is bounded", async () => {
  await expect(hashPassword("short")).rejects.toThrow();
  await expect(hashPassword("a".repeat(257))).rejects.toThrow();
  expect(await verifyPassword("$argon2id$invalid", "correct horse battery staple")).toBe(false);
});
