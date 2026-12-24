import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { expect, test } from "vitest";
import { createDisposableDatabase } from "./support";

// Uses only a disposable loopback PG instance. Production/Stage credentials
// cannot be used by createDisposableDatabase, including for read-only assertions.
test("0042 is inert, tenant-bound and grants no ability to mint or rearm to runtime", async () => {
  const isolated = await createDisposableDatabase("cod_acl");
  const db = postgres(isolated.url, { max: 1, prepare: false, ssl: false });
  const role = "nokmel_test_cod_" + randomUUID().replaceAll("-", "").slice(0, 16);
  const qRole = '"' + role + '"';
  let roleCreated = false;
  try {
    expect(await db`select count(*)::int as n from public.staging_cod_permits`).toEqual([{ n: 0 }]);
    const broad = await db`
      select a.privilege_type from pg_class c, lateral aclexplode(c.relacl) a
      where c.oid = 'public.staging_cod_permits'::regclass and a.grantee <> c.relowner
    `;
    expect(broad).toEqual([]);
    const fks = await db`
      select conname from pg_constraint
      where conrelid='public.staging_cod_permits'::regclass and contype='f'
        and cardinality(conkey)=2 and confdeltype='r' order by conname
    `;
    expect(fks.map(r => r.conname)).toEqual([
      "staging_cod_permit_buyer_fk", "staging_cod_permit_connection_fk", "staging_cod_permit_order_fk",
      "staging_cod_permit_quote_fk", "staging_cod_permit_sku_fk", "staging_cod_permit_target_fk",
      "staging_cod_permit_zone_fk",
    ]);
    const guards = await db`
      select tgname, p.prosecdef as definer, p.proconfig as settings,
        exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          where a.grantee=0 and a.privilege_type='EXECUTE') as public_exec
      from pg_trigger t join pg_proc p on p.oid=t.tgfoid
      where not t.tgisinternal and t.tgenabled='O'
        and t.tgname in ('staging_cod_order_no_fulfillment','staging_cod_permit_lifecycle')
      order by tgname
    `;
    expect(guards).toEqual([
      { tgname:"staging_cod_order_no_fulfillment", definer:true, settings:["search_path=pg_catalog, pg_temp"], public_exec:false },
      { tgname:"staging_cod_permit_lifecycle", definer:false, settings:["search_path=pg_catalog, pg_temp"], public_exec:false },
    ]);

    // Exercise the maximum future Stage runtime grant; 0042 itself grants none.
    await db.unsafe("CREATE ROLE " + qRole + " NOLOGIN");
    roleCreated = true;
    await db.unsafe("GRANT SELECT, UPDATE (bound_quote_id, consumed_at, consumed_order_id) ON TABLE public.staging_cod_permits TO " + qRole);
    const asRuntime = (query: string) => db.begin(async tx => {
      await tx.unsafe("SET LOCAL ROLE " + qRole);
      return tx.unsafe(query);
    });
    expect(await asRuntime("select count(*)::int as n from public.staging_cod_permits")).toEqual([{ n: 0 }]);
    const allowed = await asRuntime(`
      select column_name from information_schema.column_privileges
      where grantee=current_user and table_schema='public' and table_name='staging_cod_permits'
        and privilege_type='UPDATE' and is_grantable='NO' order by column_name
    `);
    expect(allowed.map(r => r.column_name)).toEqual(["bound_quote_id","consumed_at","consumed_order_id"]);
    for (const forbidden of [
      "insert into public.staging_cod_permits default values",
      "update public.staging_cod_permits set revoked_at=clock_timestamp()",
      "update public.staging_cod_permits set expires_at=clock_timestamp()",
      "update public.staging_cod_permits set sku_id=gen_random_uuid()",
      "delete from public.staging_cod_permits",
      "truncate table public.staging_cod_permits",
    ]) {
      await expect(asRuntime(forbidden)).rejects.toMatchObject({ code:"42501" });
    }
  } finally {
    try {
      if (roleCreated) {
        await db.unsafe("DROP OWNED BY " + qRole);
        await db.unsafe("DROP ROLE " + qRole);
      }
    } finally {
      await db.end();
      await isolated.drop();
    }
  }
});
