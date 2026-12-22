import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type postgres from "postgres";
import {
  client, destinationDatabase, expectedLedger, inspect, requirePlan,
  sha256, sourceDatabase, storeId, storeName, userReferences,
// @ts-expect-error Native Node .mts execution requires the exact extension; repository typecheck is noEmit.
} from "./plan.mts";

type Tx = postgres.TransactionSql;
type Row = Record<string, string | null>;
type Schema = { tables: Record<string, { columns: Record<string, { name: string; type: string }> }>; enums: Record<string, unknown> };
type ScopedTable = keyof typeof reviewedCounts;
type Data = { table: string; rows: Row[] }[];
const root = new URL("../../../drizzle/meta/", import.meta.url);
const snapshot = (index: string) => JSON.parse(readFileSync(new URL(index + "_snapshot.json", root), "utf8")) as Schema;
const old = snapshot("0033");
const current = snapshot("0040");

// Fixed reviewed source population, FK order, and source column inventory are
// intentional. A changed source requires independently reviewing a new plan,
// not guessing at a newly created row type or broadening the transfer.
const reviewedCounts = {
  stores: 1, memberships: 2, categories: 3, products: 7, product_skus: 7,
  inventory: 7, media_assets: 16, media_blobs: 16, store_shipping_zones: 2,
  manual_wallet_settings: 1, order_number_counters: 1,
  managed_bot_attempts: 10, channel_connections: 1, notification_bots: 1,
  channel_link_attempts: 8, notification_bot_attempts: 1,
  provider_bot_claims: 2, notification_targets: 1, channel_buyers: 3,
  channel_buyer_sessions: 3, channel_updates: 629, notification_bot_updates: 4,
  checkout_carts: 12, checkout_cart_items: 15, checkout_quotes: 15,
  orders: 11, order_lines: 14, inventory_reservations: 10, order_events: 23,
  manual_payment_attempts: 5, manual_payment_evidence: 4, manual_payment_evidence_blobs: 4,
  manual_payment_events: 11, manual_payment_reviews: 2,
  notification_intents: 15, notification_events: 9, notification_delivery_attempts: 9,
  channel_inquiries: 4, conversations: 5, conversation_messages: 13,
  conversation_message_sources: 25, conversation_deliveries: 13,
  conversation_telegram_bindings: 4, conversation_telegram_policies: 1,
  conversation_telegram_messages: 32, conversation_telegram_prompts: 12, invitations: 2,
} as const;
const transferTables = Object.keys(reviewedCounts) as ScopedTable[];
const emptyScopedTables = [
  "administrative_audit_events", "commercial_evidence", "conversation_telegram_challenges",
  "discovery_notes", "discovery_profiles", "value_observations",
];
const inertCipher = "retired-afnan-not-a-ciphertext";
const inertUrl = "https://retired-afnan.invalid";
const marker = "__generate_unusable_hash_on_apply__";
const columns = (schema: Schema, table: string) => Object.keys(schema.tables["public." + table]!.columns);
const col = (name: string) => {
  requirePlan(/^[a-z_]+$/.test(name), "SQL identifier");
  return '"' + name + '"';
};
const literal = (table: string) => "public." + col(table);
const scope = (table: string) => table === "stores" ? "id" : "store_id";
const projectedSecrets: Record<string, readonly string[]> = {
  channel_connections: ["bot_token_ciphertext", "webhook_secret_ciphertext", "webhook_secret_hash", "webhook_url"],
  notification_bots: ["bot_token_ciphertext", "webhook_secret_ciphertext", "webhook_secret_hash", "webhook_url"],
  channel_link_attempts: ["secret_hash", "secret_ciphertext"],
  notification_bot_attempts: ["secret_hash", "secret_ciphertext"],
  managed_bot_attempts: ["challenge_hash", "challenge_ciphertext"],
  invitations: ["token_hash"],
  provider_bot_claims: ["webhook_secret_hash", "webhook_url", "config_fingerprint"],
};
const ordered = (rows: Row[]) => rows.map(row => JSON.stringify(row)).sort();
const sortKeys = (row: Row): Row => Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)));
const digestData = (data: Data) => data.map(({table, rows}) => [table, ordered(rows.map(sortKeys))]);

function projection(schema: Schema, table: string, redact: boolean) {
  return columns(schema, table).map(name => {
    const c = col(name);
    return (redact && projectedSecrets[table]?.includes(name) ? "null::text" : c + "::text") + " as " + c;
  }).join(", ");
}

async function checkColumns(tx: Tx, schema: Schema, tables: readonly string[]) {
  for (const table of tables) {
    const actual = await tx<{column_name: string}[]>`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = ${table} order by column_name`;
    requirePlan(actual.map(row => row.column_name).join() === columns(schema, table).sort().join(), "column drift");
  }
}
async function scopedRows(tx: Tx, schema: Schema, table: string, redact = false): Promise<Row[]> {
  return [...await tx.unsafe<Row[]>(
    "select " + projection(schema, table, redact) + " from " + literal(table) + " where " + col(scope(table)) + " = $1::uuid", [storeId],
  )];
}

const lockTables = ["users", ...transferTables, ...emptyScopedTables, "operation_keys", "invitation_recipient_proofs"].sort();
const receiveTables = ["users", ...transferTables, ...emptyScopedTables, "operation_keys", "invitation_recipient_proofs"].sort();

async function verifyScopeInventory(tx: Tx, schema: Schema, tables: readonly string[]) {
  const actual = await tx<{table_name: string}[]>`select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'store_id' and udt_name = 'uuid' order by table_name`;
  const known = [...transferTables.filter(name => name !== "stores"), ...emptyScopedTables].sort();
  requirePlan(actual.map(row => row.table_name).join() === known.join(), "scope schema drift");
  await checkColumns(tx, schema, tables);
}

export function retire(table: string, r: Row, inertAt: string): Row {
  const row = { ...r };
  switch (table) {
    case "stores":
      requirePlan(row.status === "active", "source store status");
      row.order_intake_enabled = "false";
      row.order_intake_revision = String(Number(row.order_intake_revision) + 1);
      break;
    case "channel_connections":
    case "notification_bots":
      row.status = table === "channel_connections" ? "suspended" : "revoked";
      row.provider_bot_id = null;
      row.bot_username = null;
      row.bot_token_ciphertext = inertCipher;
      row.webhook_secret_hash = marker;
      row.webhook_secret_ciphertext = inertCipher;
      row.webhook_url = inertUrl;
      row.provider_verified_at = null;
      row.activated_at = null;
      row.linked_telegram_user_id = row.linked_telegram_chat_id = row.linked_telegram_username = null;
      if (table === "channel_connections") row.classic_commands_ready = "false";
      else row.last_test_at = row.last_test_status = row.last_test_error_code = null;
      break;
    case "provider_bot_claims":
      // Retain the old provider ID as a quarantine tombstone. Never permit a
      // fresh claim of the old identity or claim the external effect resolved.
      row.phase = "uncertain";
      row.unresolved_external_effect = "true";
      row.webhook_url = inertUrl;
      row.webhook_secret_hash = marker;
      row.config_fingerprint = row.allow_widget_queries = null;
      row.last_error_code = "retired_afnan_" + r.phase + (r.last_error_code ? "_" + r.last_error_code : "");
      break;
    case "channel_link_attempts":
    case "notification_bot_attempts":
      requirePlan(["confirmed", "superseded", "expired"].includes(row.state ?? "") &&
        Date.parse(row.expires_at ?? "") < Date.parse(inertAt), "nonterminal link attempt");
      row.secret_hash = marker;
      row.secret_ciphertext = null;
      break;
    case "managed_bot_attempts":
      requirePlan(Date.parse(row.expires_at ?? "") < Date.parse(inertAt), "nonterminal managed attempt");
      row.challenge_hash = marker;
      row.challenge_ciphertext = null;
      row.revoked_at ??= inertAt;
      break;
    case "invitations":
      requirePlan(!!row.accepted_at && Date.parse(row.expires_at ?? "") < Date.parse(inertAt), "nonterminal invitation");
      row.token_hash = marker;
      break;
    case "notification_targets":
      row.active = "false";
      break;
    case "conversation_telegram_bindings":
      row.revoked_at ??= inertAt;
      break;
    case "conversation_telegram_prompts":
      requirePlan(!!row.consumed_at || !!row.cancelled_at, "nonterminal conversation prompt");
      break;
    case "conversation_telegram_policies":
      row.store_bot_fallback_enabled = "false";
      row.merchant_relay_disabled_at ??= inertAt;
      break;
    case "channel_buyer_sessions":
      Object.assign(row, {
        view: "home", language_return_view: null, input_state: "none",
        navigation_revision: String(Number(row.navigation_revision) + 1),
        active_message_id: null, active_message_kind: null, view_delivery_until: null, prompt_message_id: null,
        checkout_step: null, checkout_quote_id: null, checkout_zone_query: null,
        checkout_input_update_id: null, payment_order_id: null, payment_step: null, payment_input_update_id: null,
        pending_product_id: null, cart_editor: null,
      });
      break;
    case "manual_wallet_settings":
      row.enabled = "false";
      break;
    case "channel_updates":
      requirePlan(row.status === "processed" && !row.lease_until, "nonterminal webhook update");
      row.payment_proof_file_id = null;
      break;
    case "channel_inquiries":
      requirePlan(["sent", "unknown", "failed"].includes(row.status ?? ""), "nonterminal inquiry");
      break;
    case "conversation_deliveries":
      requirePlan(["sent", "unknown", "failed"].includes(row.status ?? "") &&
        !row.claim_token && !row.lease_until && !row.started_at, "nonterminal conversation delivery");
      break;
    case "notification_events":
      requirePlan(["sent", "unknown", "failed", "superseded", "abandoned"].includes(row.status ?? "") &&
        !row.lease_until && !row.lease_owner, "nonterminal notification event");
      break;
    case "notification_intents":
      requirePlan(["sent", "unknown", "failed"].includes(row.status ?? "") &&
        !row.lease_until && !row.lease_owner, "nonterminal notification intent");
      break;
    case "inventory_reservations":
      requirePlan(["released", "consumed"].includes(row.status ?? ""), "active inventory reservation");
      break;
    case "checkout_quotes":
      requirePlan(["confirmed", "superseded"].includes(row.status ?? ""), "active checkout quote");
      break;
    default:
      break;
  }
  return row;
}

type Identity = { source: string; destination: string; inserted: Row | null };
async function identities(src: Tx, dst: Tx, data: Data, operationRows: Row[], inertAt: string): Promise<Identity[]> {
  const users = new Set<string>();
  for (const [table, column] of userReferences) {
    for (const row of data.find(x => x.table === table)?.rows ?? []) {
      if (row[column]) users.add(row[column]!);
    }
  }
  for (const row of operationRows) if (row.actor_user_id) users.add(row.actor_user_id);
  requirePlan(users.size === 3, "source identity count");
  const fields = ["id", "email", "status", "is_platform_admin", "created_at", "updated_at", "disabled_at"];
  const owner = data.find(x => x.table === "memberships")!.rows.filter(row => row.role === "owner" && row.status === "active");
  requirePlan(owner.length === 1, "active owner");
  const revoked = data.find(x => x.table === "memberships")!.rows.filter(row => row.role === "member" && row.status === "revoked");
  requirePlan(revoked.length === 1, "revoked member");
  const rows = await src.unsafe<Row[]>("select " + fields.map(f => col(f) + "::text as " + col(f)).join(", ") +
    " from public.users where id::text in (" + [...users].map((_, i) => "$" + (i + 1) + "::text").join(", ") + ")", [...users]);
  requirePlan(rows.length === users.size, "source identity resolution");

  const result: Identity[] = [];
  for (const source of rows) {
    const matching = await dst<{id: string; status: string; is_platform_admin: boolean; same_email: boolean}[]>`
      select id::text, status::text, is_platform_admin, lower(trim(email)) = lower(trim(${source.email})) as same_email
      from public.users where id = ${source.id}::uuid or lower(trim(email)) = lower(trim(${source.email}))`;
    if (source.id === owner[0].user_id) {
      requirePlan(source.is_platform_admin === "false" && source.status === "active" && matching.length === 1 &&
        matching[0].same_email && !matching[0].is_platform_admin && matching[0].status === "active", "owner identity mapping");
      result.push({ source: source.id!, destination: matching[0].id, inserted: null });
    } else {
      requirePlan(matching.length === 0, "historical identity collision");
      // Non-login synthetic identities preserve historical FK attribution but
      // cannot import an email/password or a platform administrator privilege.
      result.push({ source: source.id!, destination: source.id!, inserted: {
        id: source.id!, email: "legacy-afnan-" + source.id + "@example.invalid",
        status: "disabled", is_platform_admin: "false", password_hash: "!retired-afnan-no-password!",
        created_at: source.created_at, updated_at: inertAt, disabled_at: inertAt,
      } });
    }
  }
  requirePlan(new Set(result.map(r => r.destination)).size === result.length, "identity mapping collision");
  return result.sort((a,b) => a.source.localeCompare(b.source));
}

const businessOps = /^(?:catalog\.(?:category\.create|product\.(?:create|publish|update))|media\.upload|orders\.(?:accept|collect|correct_address|deliver|prepare|ship)|payments\.(?:review|wallet)|store\.(?:otherAreaShipping|sales-process|settings|zone\.create))$/;
async function operations(src: Tx) {
  // Operation scopes are exact second segments, never a fuzzy result search.
  const rows = await src.unsafe<Row[]>("select " + projection(old, "operation_keys", false) +
    " from public.operation_keys where split_part(operation, ':', 2)=$1::text or (operation='store.create' and result->>'storeId'=$1::text)", [storeId]);
  const keep: Row[] = [];
  let omitted = 0;
  for (const row of rows) {
    const kind = row.operation!.split(":")[0];
    const result = JSON.parse(row.result!);
    if (/^(channel\.telegram\.|notifications\.bot\.)/.test(kind)) {
      omitted++; // old provider retry/replay receipts must not be imported.
      continue;
    }
    requirePlan(kind === "store.create" || businessOps.test(kind), "unreviewed operation scope");
    requirePlan(result.storeId === storeId || (kind === "payments.review" && row.operation!.split(":")[1] === storeId), "operation scope mismatch");
    keep.push(row);
  }
  return { rows: keep, omitted };
}
function remap(table: string, row: Row, mapping: Map<string, string>): Row {
  const out = { ...row };
  const refs = table === "operation_keys" ? [["operation_keys", "actor_user_id"]] : userReferences;
  for (const [target, field] of refs) {
    if (target !== table || !out[field]) continue;
    const id = mapping.get(out[field]!);
    requirePlan(id, "missing remap");
    out[field] = id;
  }
  return out;
}

export async function prepare(src: Tx, dst: Tx, checkSchema = true) {
  if (checkSchema) {
    await verifyScopeInventory(src, old, lockTables);
    await verifyScopeInventory(dst, current, receiveTables);
  }
  const [clock] = await src<{ latest: string }[]>`select max(updated_at)::text as latest from public.stores where id=${storeId}::uuid`;
  // A fixed timestamp derived from the reviewed data keeps plan/apply stable.
  // It must be after all expired credentials, which retire() independently verifies.
  const inertAt = "2026-12-22 00:00:00+00";
  requirePlan(clock?.latest && Date.parse(clock.latest) <= Date.parse(inertAt), "source store changed after review");
  const [matches] = await dst`select count(*)::int n from public.stores where id=${storeId}::uuid or name=${storeName} or name_ar=${storeName}`;
  requirePlan(matches.n === 0, "destination store exists");
  for (const table of emptyScopedTables) {
    requirePlan((await scopedRows(src, old, table)).length === 0, "new source scope");
    requirePlan((await scopedRows(dst, current, table)).length === 0, "destination scope exists");
  }
  const source: Data = [];
  for (const table of transferTables) {
    const rows = await scopedRows(src, old, table, true);
    requirePlan(rows.length === reviewedCounts[table], "source count mismatch");
    requirePlan((await scopedRows(dst, current, table)).length === 0, "destination scope exists");
    if (columns(old, table).includes("id")) {
      const ids = rows.map(row => row.id);
      const duplicates = await dst.unsafe<Row[]>("select id::text from " + literal(table) +
        " where id::text in (" + ids.map((_, i) => "$" + (i + 1) + "::text").join(", ") + ")", ids);
      requirePlan(duplicates.length === 0, "destination UUID collision");
    }
    source.push({ table, rows });
  }
  const originalStore = source[0].rows[0];
  requirePlan(originalStore.name === storeName || originalStore.name_ar === storeName, "source store");
  const ops = await operations(src);
  const identity = await identities(src, dst, source, ops.rows, inertAt);
  const mapping = new Map(identity.map(row => [row.source, row.destination]));
  const data: Data = [
    {table: "users", rows: identity.flatMap(x => x.inserted ? [x.inserted] : [])},
    ...source.map(({table, rows}) => ({table, rows: rows.map(row => remap(table, retire(table, row, inertAt), mapping))})),
    {table: "operation_keys", rows: ops.rows.map(row => remap("operation_keys", row, mapping))},
  ];
  // Validate the reviewed non-UUID unique identities before approving a plan.
  for (const [table, keys] of [
    ["provider_bot_claims", ["provider", "provider_bot_id"]],
    ["managed_bot_attempts", ["suggested_username"]],
    ["managed_bot_attempts", ["child_bot_id"]],
    ["users", ["email"]],
    ["operation_keys", ["actor_user_id", "operation", "key"]],
  ] as const) {
    const rows = data.find(x => x.table === table)!.rows;
    for (const row of rows) {
      if (keys.some(k => row[k] === null)) continue;
      const conflicts = await dst.unsafe<Row[]>("select 1 as collision from " + literal(table) +
        " where " + keys.map((key, i) => col(key) + "::text=$" + (i + 1) + "::text").join(" and ") + " limit 1",
        keys.map(key => row[key]));
      requirePlan(conflicts.length === 0, "destination natural-key collision");
    }
  }
  // Self-FK on conversation_messages parent_id: parents precede children.
  data.find(x => x.table === "conversation_messages")!.rows.sort((a,b) => Number(a.seq) - Number(b.seq));
  const invitations = source.find(x => x.table === "invitations")!.rows.map(r => r.id!);
  const proof = await src.unsafe<Row[]>("select invitation_id::text from public.invitation_recipient_proofs where invitation_id::text in (" +
    invitations.map((_,i) => "$" + (i + 1) + "::text").join(", ") + ")", invitations);
  // Auth proof records and provider operation keys are deliberately not copied.
  const digest = sha256(JSON.stringify({ source: digestData(source), data: digestData(data), identity,
    omittedProviderOperationKeys: ops.omitted, omittedExpiredInvitationProofs: proof.length }));
  return { data, digest, count: data.map(x => ({ table: x.table, rows: x.rows.length })),
    omittedProviderOperationKeys: ops.omitted, omittedExpiredInvitationProofs: proof.length };
}

function materialize(data: Data): Data {
  return data.map(({table, rows}) => ({table, rows: rows.map(row => Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key,
      projectedSecrets[table]?.includes(key) && value === marker ? randomBytes(32).toString("hex") : value])
  ))}));
}

// Cast each textual field using the reviewed target column type. Unlike
// jsonb_populate_recordset with JSON strings, this preserves JSON objects,
// JSON null versus SQL NULL, arrays, bytea and exact numeric values.
function typedFields(table: string, names: string[]) {
  return names.map(name => {
    const field = current.tables["public." + table]?.columns[name];
    requirePlan(field, "target column");
    const kind = field.type;
    const base = kind.replace(/\[\]$/, "");
    const type = current.enums["public." + base] ?
      "public." + col(base) + (kind.endsWith("[]") ? "[]" : "") : kind;
    requirePlan(type.startsWith("public.") ||
      /^(?:bigint|boolean|bytea|date|integer|jsonb|numeric|text|uuid|varchar\([0-9]+\)|timestamp(?: \([0-9]+\))? with time zone)(?:\[\])?$/.test(type), "target cast type");
    col(name);
    return "(item->>'" + name + "')::" + type + " as " + col(name);
  }).join(", ");
}

export async function insertData(dst: Tx, data: Data) {
  for (const {table, rows} of data) {
    for (let offset = 0; offset < rows.length; offset += 100) {
      const chunk = rows.slice(offset, offset + 100);
      const names = Object.keys(chunk[0]);
      requirePlan(names.every(name => columns(current, table).includes(name)), "insert column");
      // JSON/text/bytea/numeric/timestamp input passes through the native column
      // type parser. No client number coercion or bytea encoding/re-encoding.
      await dst.unsafe("insert into " + literal(table) + " (" + names.map(col).join(", ") + ") select " +
        typedFields(table, names) + " from jsonb_array_elements($1::text::jsonb) as item", [JSON.stringify(chunk)]);
    }
  }
}

export async function readback(dst: Tx, data: Data) {
  for (const {table, rows} of data) {
    if (!rows.length) continue;
    const names = Object.keys(rows[0]);
    const fields = names.map(name => col(name) + "::text as " + col(name)).join(", ");
    let actual: Row[];
    if (table === "users") {
      actual = [...await dst.unsafe<Row[]>("select " + fields + " from public.users where id::text in (" +
        rows.map((_,i) => "$" + (i + 1) + "::text").join(", ") + ")", rows.map(row => row.id))];
    } else if (table === "operation_keys") {
      actual = [];
      for (const row of rows) {
        actual.push(...await dst.unsafe<Row[]>("select " + fields + " from public.operation_keys where actor_user_id=$1::uuid and operation=$2::text and key=$3::text",
          [row.actor_user_id, row.operation, row.key]));
      }
    } else {
      actual = [...await dst.unsafe<Row[]>("select " + fields + " from " + literal(table) +
        " where " + col(scope(table)) + "=$1::uuid", [storeId])];
    }
    // Normalize literal boolean strings and fixed timestamps to PostgreSQL's
    // output spelling by using the same text round trip for expected rows.
    const canonical: Row[] = [];
    for (let offset = 0; offset < rows.length; offset += 100) {
      canonical.push(...await dst.unsafe<Row[]>("select " + fields +
        " from (select " + typedFields(table, names) + " from jsonb_array_elements($1::text::jsonb) as item) as normalized", [JSON.stringify(rows.slice(offset, offset + 100))]));
    }
    requirePlan(JSON.stringify(ordered(actual.map(sortKeys))) === JSON.stringify(ordered(canonical.map(sortKeys))), "readback mismatch");
  }
}

async function main() {
  const [, , operation, expected] = process.argv;
  requirePlan((operation === "plan" && process.argv.length === 3) ||
    (operation === "apply" && process.argv.length === 4 && /^[a-f0-9]{64}$/.test(expected ?? "")), "operation");
  const apply = operation === "apply";
  if (apply) requirePlan(process.env.NOKMEL_AFNAN_SOURCE_WRITES_ISOLATED === "confirmed" &&
    process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_REF === "refs/heads/main", "protected apply");
  const ledger = expectedLedger();
  const source = client(process.env.NOKMEL_AFNAN_SOURCE_URL ?? "", sourceDatabase);
  const destination = client(process.env.NOKMEL_AFNAN_DESTINATION_URL ?? "", destinationDatabase);
  let committed = false;
  try {
    const result = await source.begin(async src => {
      await inspect(src, sourceDatabase, ledger.slice(0,34), !apply, apply ? lockTables : []);
      const prepared = await destination.begin(async dst => {
        await inspect(dst, destinationDatabase, ledger, !apply, apply ? receiveTables : []);
        const plan = await prepare(src, dst);
        if (!apply) return { plan, inserted: null };
        requirePlan(plan.digest === expected, "approved plan changed");
        const inserted = materialize(plan.data);
        await insertData(dst, inserted);
        await readback(dst, inserted);
        return { plan, inserted };
      });
      committed = apply;
      if (prepared.inserted) {
        await destination.begin(async dst => {
          await inspect(dst, destinationDatabase, ledger, true);
          await readback(dst, prepared.inserted!);
        });
      }
      return { operation, digest: prepared.plan.digest, rows: prepared.plan.count,
        omittedProviderOperationKeys: prepared.plan.omittedProviderOperationKeys,
        omittedExpiredInvitationProofs: prepared.plan.omittedExpiredInvitationProofs,
        postCommitVerified: apply };
    });
    console.log(JSON.stringify(result, null, 2));
  } catch {
    // A lost commit response is also ambiguous. Do not retry or delete source.
    if (apply) console.error(committed ? "Destination committed; post-commit verification failed." :
      "Apply failed or commit outcome is unknown; inspect destination before retry.");
    throw new Error("transfer failed");
  } finally {
    await Promise.allSettled([source.end({ timeout: 3 }), destination.end({ timeout: 3 })]);
  }
}

if (import.meta.main) main().catch(() => {
  console.error("Afnan transfer stopped; source database must be retained.");
  process.exitCode = 1;
});
