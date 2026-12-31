import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// Keep all existing assertions and tests. CI starts a cold dev server and a
// successful authenticated redirect can take longer than the default 5s.
export default defineConfig({
  ...base,
  expect: { ...base.expect, timeout: 20_000 },
  timeout: 60_000,
  workers: process.env.CI ? 1 : base.workers,
});
