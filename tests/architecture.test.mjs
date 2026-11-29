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

test("commerce stays independent from entry points, channels and agents", () => {
  const files = readdirSync(root, { recursive: true }).filter((file) => /\.[cm]?[jt]sx?$/.test(file));
  for (const file of files) {
    for (const target of dependencies(file)) {
      if (file.startsWith("modules/")) {
        assert.doesNotMatch(target, /^(app|ui|channels|agents|next|react|react-dom|openai|ai|grammy|telegraf|whatsapp-web\.js)(\/|$)|^@ai-sdk\//, file);
      }
      if (file.startsWith("ui/") || file.startsWith("i18n/")) {
        assert.doesNotMatch(target, /^(db|modules|channels|agents|drizzle-orm|postgres)(\/|$)/, file);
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
