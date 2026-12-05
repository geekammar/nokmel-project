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
        assert.doesNotMatch(target, /^(app|ui|channels|agents|next|react|react-dom|openai|ai|grammy|telegraf|node-telegram-bot-api|whatsapp-web\.js)(\/|$)|^(@ai-sdk|@grammyjs|telegraf)\//, file);
        if (!file.startsWith("modules/identity/")) {
          assert.doesNotMatch(target, /^@node-rs\/argon2(\/|$)/, file);
        }
        if (target.startsWith("modules/")) {
          const own = moduleName(file);
          const targetModule = moduleName(target);
          if (targetModule !== own) {
            assert.ok(
              new RegExp(`^modules/${targetModule}(/index)?$`).test(target) ||
                publicModuleContracts.has(target),
              file,
            );
          }
        }
        if (!file.startsWith("modules/channels/")) {
          assert.doesNotMatch(target, /^modules\/channels(\/|$)/, file);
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
  "checkout",
  "identity",
  "inventory",
  "media",
  "notifications",
  "operations",
  "orders",
  "payments",
  "stores",
];

const channelModules = ["channels"];

const publicModuleContracts = new Set([
  "modules/notifications/delivery-intents",
  "modules/notifications/enqueue",
]);

test("channel-specific identifiers and providers stay outside commerce", () => {
  for (const moduleName of commerceModules) {
    const files = readdirSync(new URL(`modules/${moduleName}/`, root), { recursive: true })
      .filter((file) => /\.[cm]?[jt]sx?$/.test(file));
    for (const file of files) {
      const code = readFileSync(new URL(`modules/${moduleName}/${file}`, root), "utf8");
      assert.doesNotMatch(
        code,
        /\b(?:telegram|providerUserId|channelId|channel_connections|channel_buyers)\b/i,
        `${moduleName}/${file} must not contain channel-specific identifiers`,
      );
    }
  }
});

test("commerce and channel modules expose public entry points and keep providers behind media", () => {
  for (const moduleName of [...commerceModules, ...channelModules]) {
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
        /^(@vercel\/blob|@aws-sdk\/|@google-cloud\/storage|minio|grammy|@grammyjs\/|telegraf|node-telegram-bot-api)(\/|$)/,
        `${file} must use the media storage contract instead of a provider SDK`,
      );
      if (target.startsWith("modules/")) {
        const targetModule = moduleName(target);
        if (targetModule !== moduleName(file)) {
          assert.ok(
            /^modules\/[a-z-]+(\/index)?$/.test(target) ||
              publicModuleContracts.has(target),
            file,
          );
        }
      }
    }
  }
});

test("notification events stay transport-neutral and merchant bots stay outside commerce", () => {
  const files = readdirSync(new URL("modules/notifications/", root), { recursive: true })
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file));
  for (const file of files) {
    const code = readFileSync(new URL(`modules/notifications/${file}`, root), "utf8");
    assert.doesNotMatch(
      code,
      /\b(?:TelegramProvider|sendMessage|botTokenCiphertext|webhookSecretCiphertext|channel_connections|channel_bots)\b/,
      `notifications/${file} must not render or send a specific transport payload`,
    );
  }
  const channelFiles = readdirSync(new URL("modules/channels/", root), { recursive: true })
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file));
  for (const file of channelFiles) {
    const code = readFileSync(new URL(`modules/channels/${file}`, root), "utf8");
    if (file.includes("notification")) {
      assert.doesNotMatch(
        code,
        /modules\/checkout\/confirm|modules\/payments\/review/,
        `channels/${file} must use public commerce entry points`,
      );
    }
  }
});

test("conversations keep transport identity and rendering behind adapters", () => {
  const files = readdirSync(new URL("modules/conversations/", root)).filter((file) => file.endsWith(".ts"));
  assert.ok(files.includes("index.ts"));
  for (const file of files) {
    const source = readFileSync(new URL(`modules/conversations/${file}`, root), "utf8");
    assert.doesNotMatch(source, /\b(?:TelegramProvider|telegramChatId|telegramMessageId|providerBotId|botTokenCiphertext)\b/);
    assert.ok(!dependencies(`modules/conversations/${file}`).some((dependency) =>
      /^(?:modules\/channels|app\/|ui\/)/.test(dependency)));
  }
});
