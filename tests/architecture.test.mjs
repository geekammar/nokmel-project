import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, posix } from "node:path";
import { test } from "node:test";
import ts from "typescript";

const root = new URL("../src/", import.meta.url);

function dependencies(path) {
  const code = readFileSync(new URL(path, root), "utf8");
  const source = ts.preProcessFile(code, true, true);
  return source.importedFiles.map(({ fileName }) => {
    if (fileName.startsWith("@/")) return fileName.slice(2);
    if (fileName.startsWith(".")) return posix.normalize(posix.join(dirname(path), fileName));
    return fileName;
  });
}

function moduleName(path) {
  return path.split("/")[1];
}

test("commerce stays independent from entry points, channels and agents", () => {
  const files = readdirSync(root, { recursive: true }).filter((file) => /\.[cm]?[jt]sx?$/.test(file));
  for (const file of files) {
    for (const target of dependencies(file)) {
      if (file.startsWith("modules/")) {
        assert.doesNotMatch(target, /^(app|ui|channels|agents|next|react|react-dom|openai|ai|grammy|telegraf|whatsapp-web\.js)(\/|$)|^@ai-sdk\//, file);
        if (!file.startsWith("modules/identity/")) {
          assert.doesNotMatch(target, /^@node-rs\/argon2(\/|$)/, file);
        }
        if (target.startsWith("modules/")) {
          const own = moduleName(file);
          const targetModule = moduleName(target);
          if (targetModule !== own) {
            assert.match(target, new RegExp(`^modules/${targetModule}(/index)?$`), file);
          }
        }
      } else if (target.startsWith("modules/")) {
        assert.match(target, /^modules\/[a-z-]+(\/index)?$/, file);
      }
      if (target.startsWith("@node-rs/argon2") && !file.startsWith("modules/identity/")) {
        assert.fail(`${file} may only hash credentials through the identity module`);
      }
      if (file.startsWith("ui/") || file.startsWith("i18n/")) {
        assert.doesNotMatch(target, /^(db|modules|channels|agents|drizzle-orm|postgres)(\/|$)/, file);
      }
      if (file.startsWith("shared/")) {
        assert.doesNotMatch(target, /^(db|modules|app|ui|channels|agents|next|react|react-dom)(\/|$)/, file);
      }
      if (!file.startsWith("db/")) {
        assert.doesNotMatch(target, /^(drizzle-orm\/postgres-js|postgres)(\/|$)/, file);
      }
      if (file.startsWith("channels/") || file.startsWith("agents/")) {
        assert.doesNotMatch(target, /^(db|drizzle-orm)(\/|$)/, file);
      }
    }
  }
});

const commerceModules = [
  "catalog",
  "identity",
  "inventory",
  "media",
  "operations",
  "stores",
];

test("commerce modules expose public entry points and keep providers behind media", () => {
  for (const moduleName of commerceModules) {
    assert.ok(
      readdirSync(new URL(`modules/${moduleName}/`, root)).includes("index.ts"),
      `${moduleName} must expose index.ts`,
    );
  }

  const files = readdirSync(root, { recursive: true }).filter((file) => /\.[cm]?[jt]sx?$/.test(file));
  for (const file of files) {
    for (const target of dependencies(file)) {
      assert.doesNotMatch(
        target,
        /^(@vercel\/blob|@aws-sdk\/|@google-cloud\/storage|minio)(\/|$)/,
        `${file} must use the media storage contract instead of a provider SDK`,
      );
      if (target.startsWith("modules/")) {
        const targetModule = moduleName(target);
        if (targetModule !== moduleName(file)) {
          assert.match(target, /^modules\/[a-z-]+(\/index)?$/, file);
        }
      }
    }
  }
});
