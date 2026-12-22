import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkServerIdentity } from "node:tls";
import postgres from "postgres";

export const storeId = "891e202b-3edc-4f63-b294-dd0c330a5e28";
export const storeName = "متجر أفنان للعطور";
export const sourceDatabase = "nokmel_staging";
export const destinationDatabase = "nokmel_staging_clean";
export const role = "nokmel_migrator";
// Same isolated endpoint fingerprint as the reviewed Staging inbox operator.
const endpointPin = "ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4";
export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export function requirePlan(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

export function validateTransport(connection: string, database: string) {
  const url = new URL(connection);
  const port = url.port;
  requirePlan(database === sourceDatabase || database === destinationDatabase, "database");
  requirePlan(sha256(JSON.stringify([url.hostname, destinationDatabase, role, "nokmel_render_staging"])) === endpointPin,
    "endpoint");
  requirePlan(["postgres:", "postgresql:"].includes(url.protocol) && url.username === role &&
    url.pathname === "/" + database && (!port || port === "5432") && url.password &&
    !url.hash && [...url.searchParams.keys()].sort().join(",") === "channel_binding,sslmode" &&
    url.searchParams.get("channel_binding") === "require" &&
    ["require", "verify-full"].includes(url.searchParams.get("sslmode") ?? ""), "connection policy");
  return url.hostname;
}

export function client(connection: string, database: string) {
  const hostname = validateTransport(connection, database);
  return postgres(connection, {
    max: 1, prepare: false, connect_timeout: 8, channel_binding: "require", onnotice: () => {},
    ssl: { rejectUnauthorized: true, minVersion: "TLSv1.2",
      checkServerIdentity: (_name, cert) => checkServerIdentity(hostname, cert) },
  });
}

export function expectedLedger() {
  const dir = new URL("../../../drizzle/", import.meta.url);
  const journal = JSON.parse(readFileSync(new URL("meta/_journal.json", dir), "utf8")) as {
    entries: { idx: number; tag: string; when: number }[];
  };
  requirePlan(journal.entries.length === 41 && journal.entries.every((entry, index) =>
    entry.idx === index && /^[0-9]{4}_[a-z0-9_]+$/.test(entry.tag) && Number.isSafeInteger(entry.when)), "journal");
  return journal.entries.map(entry => ({
    hash: sha256(readFileSync(new URL(entry.tag + ".sql", dir))),
    created_at: String(entry.when),
  }));
}

type Transaction = postgres.TransactionSql;

export async function inspect(tx: Transaction, database: string, expected: ReturnType<typeof expectedLedger>, readOnly = true, lockTables: readonly string[] = []) {
  if (readOnly) await tx`set transaction isolation level repeatable read read only`;
  else await tx`set transaction isolation level repeatable read read write`;
  await tx`set local search_path = pg_catalog, pg_temp`;
  await tx`set local statement_timeout = '15s'`;
  await tx`set local lock_timeout = '3s'`;
  await tx`set local timezone = 'UTC'`;
  await tx`set local datestyle = 'ISO, YMD'`;
  await tx`set local bytea_output = 'hex'`;
  if (lockTables.length) {
    requirePlan(!readOnly && lockTables.every(table => /^[a-z_]+$/.test(table)), "lock policy");
    // Lock before the first snapshot read; NOWAIT makes an unexpected writer a failure.
    await tx.unsafe("lock table " + lockTables.map(table => "public." + table).join(", ") +
      (database === sourceDatabase ? " in share mode nowait" : " in share row exclusive mode nowait"));
  }
  const [identity] = await tx`select current_database() as db, current_user as actor, session_user as session_actor,
    current_setting('transaction_read_only') as read_only, current_setting('transaction_isolation') as isolation`;
  requirePlan(identity?.db === database && identity.actor === role && identity.session_actor === role &&
    identity.read_only === (readOnly ? "on" : "off") && identity.isolation === "repeatable read", "database identity");
  const ledger = await tx`select hash, created_at::text as created_at from drizzle.__drizzle_migrations order by created_at, id`;
  requirePlan(JSON.stringify([...ledger]) === JSON.stringify(expected), "migration ledger");
}

export const userReferences = [
  ["stores", "created_by"], ["memberships", "user_id"], ["products", "created_by"],
  ["channel_connections", "linked_by_user_id"], ["channel_link_attempts", "confirmed_by_user_id"],
  ["conversation_messages", "sender_user_id"], ["conversation_telegram_bindings", "user_id"],
  ["conversation_telegram_challenges", "owner_user_id"], ["commercial_evidence", "created_by"],
  ["discovery_notes", "created_by"], ["discovery_profiles", "archived_by"], ["discovery_profiles", "created_by"],
  ["discovery_profiles", "updated_by"], ["invitations", "accepted_by"], ["invitations", "created_by"],
  ["invitations", "revoked_by"], ["managed_bot_attempts", "owner_id"], ["manual_payment_events", "actor_user_id"],
  ["manual_payment_reviews", "reviewer_user_id"], ["media_assets", "owner_user_id"],
  ["notification_bot_attempts", "confirmed_by_user_id"], ["notification_bots", "created_by_user_id"],
  ["order_events", "actor_user_id"], ["value_observations", "created_by"], ["administrative_audit_events", "actor_user_id"],
] as const;

const globalKeys = [
  ["channel_connections", "provider_bot_id", "provider"],
  ["notification_bots", "provider_bot_id", "provider"],
  ["provider_bot_claims", "provider_bot_id", "provider"],
  ["managed_bot_attempts", "child_bot_id"],
  ["managed_bot_attempts", "suggested_username"],
] as const;

async function inventory(src: Transaction, dst: Transaction) {
  const sourceStore = await src`select id from public.stores where id = ${storeId}::uuid
    and (name = ${storeName} or name_ar = ${storeName})`;
  requirePlan(sourceStore.length === 1, "source store");
  const [destination] = await dst`select count(*)::int as matches from public.stores
    where id = ${storeId}::uuid or name = ${storeName} or name_ar = ${storeName}`;
  const tables = await src<{ table_name: string; has_uuid_id: boolean }[]>`select table_name,
    bool_or(column_name = 'id' and udt_name = 'uuid') as has_uuid_id
    from information_schema.columns where table_schema = 'public'
    group by table_name having bool_or(column_name = 'store_id' and udt_name = 'uuid')
    order by table_name`;
  const rows: { table: string; source: number; destination: number; idCollisions: number | null }[] = [];
  for (const { table_name: table, has_uuid_id: hasId } of tables) {
    const identifier = src("public." + table);
    const [source] = await src`select count(*)::int as n from ${identifier} where store_id = ${storeId}::uuid`;
    const [target] = await dst`select count(*)::int as n from ${dst("public." + table)} where store_id = ${storeId}::uuid`;
    let idCollisions: number | null = null;
    if (hasId) {
      const ids = await src<{ id: string }[]>`select id from ${identifier} where store_id = ${storeId}::uuid`;
      const [collision] = await dst`select count(*)::int as n from ${dst("public." + table)}
        where id = any(${ids.map(row => row.id)}::uuid[])`;
      idCollisions = collision.n;
    }
    rows.push({ table, source: source.n, destination: target.n, idCollisions });
  }

  const users = new Set<string>();
  for (const [table, column] of userReferences) {
    const references = await src<{ id: string }[]>`select distinct ${src(column)} as id from ${src("public." + table)}
      where ${src(table === "stores" ? "id" : "store_id")} = ${storeId}::uuid and ${src(column)} is not null`;
    for (const { id } of references) users.add(id);
  }
  const userRows = await src<{ id: string; email: string; is_platform_admin: boolean; membership: string | null }[]>`
    select u.id, lower(trim(u.email)) as email, u.is_platform_admin, m.role::text as membership
    from public.users u left join public.memberships m on m.user_id = u.id and m.store_id = ${storeId}::uuid
    where u.id = any(${[...users]}::uuid[])`;
  requirePlan(userRows.length === users.size, "source users");
  const identityPlan = [];
  for (const user of userRows) {
    const matches = await dst`select id = ${user.id}::uuid as same_id, lower(trim(email)) = ${user.email} as same_email,
      is_platform_admin, status::text as status from public.users
      where id = ${user.id}::uuid or lower(trim(email)) = ${user.email}`;
    identityPlan.push({ membership: user.membership, sourcePlatformAdmin: user.is_platform_admin, matches: [...matches] });
  }
  const providerKeyCollisions = [];
  for (const [table, column, provider] of globalKeys) {
    const sourceProvider = provider ? src(provider) : src`null::text`;
    const destinationProvider = provider ? dst(provider) : dst`null::text`;
    const keys = await src<{ key: string; provider: string | null }[]>`
      select ${src(column)} as key, ${sourceProvider}::text as provider from ${src("public." + table)}
      where store_id = ${storeId}::uuid and ${src(column)} is not null`;
    let matches = 0;
    for (const key of keys) {
      const [collision] = await dst`select count(*)::int as n from ${dst("public." + table)}
        where ${dst(column)} = ${key.key} and ${destinationProvider}::text is not distinct from ${key.provider}::text`;
      matches += collision.n;
    }
    providerKeyCollisions.push({ table, key: column, matches });
  }
  const [history] = await src`select
    (select count(*)::int from public.invitation_recipient_proofs proof join public.invitations invitation
      on invitation.id = proof.invitation_id where invitation.store_id = ${storeId}::uuid) as invitation_recipient_proofs,
    (select count(*)::int from public.provider_bot_claims where store_id = ${storeId}::uuid
      and (phase = 'uncertain' or unresolved_external_effect)) as uncertain_provider_effects,
    (select count(*)::int from public.operation_keys
      where actor_user_id = any(${[...users]}::uuid[]) and result::text like ${"%" + storeId + "%"}) as operation_key_candidates,
    (select coalesce(sum(octet_length(bytes)), 0)::int from public.media_blobs where store_id = ${storeId}::uuid) as media_bytes,
    (select coalesce(sum(octet_length(bytes)), 0)::int from public.manual_payment_evidence_blobs
      where store_id = ${storeId}::uuid) as payment_evidence_bytes`;
  return { operation: "plan", applyImplemented: false, storeId, destinationStoreMatches: destination.matches,
    tables: rows, identityPlan, providerKeyCollisions, history };
}

async function main() {
  requirePlan(process.argv.length === 3 && process.argv[2] === "plan", "plan operation");
  const expected = expectedLedger();
  const source = client(process.env.NOKMEL_AFNAN_SOURCE_URL ?? "", sourceDatabase);
  const target = client(process.env.NOKMEL_AFNAN_DESTINATION_URL ?? "", destinationDatabase);
  try {
    const result = await source.begin(async src => {
      await inspect(src, sourceDatabase, expected.slice(0, 34));
      return target.begin(async dst => {
        await inspect(dst, destinationDatabase, expected);
        return inventory(src, dst);
      });
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await Promise.allSettled([source.end({ timeout: 3 }), target.end({ timeout: 3 })]);
  }
}

if (import.meta.main) {
  main().catch(() => {
    console.error("Afnan staging inventory failed or an unsupported operation was requested.");
    process.exitCode = 1;
  });
}
