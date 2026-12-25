import { systemCatalogSQL } from "../../scripts/ops/staging-cod/neon-system-catalog.mjs";

// A callback to psql in the caller's own isolated PG18 container (never a URL).
// The unprivileged login ci_transport already exists in that fixture. No grants,
// second container, provider DB, real issuer, functions executed or table rows.
export function proveNeonCatalogDrift(sql: (statement: string) => string): void {
  const sig = "ci_telemetry.catalog_guard_fixture()";
  const marker = (body: number) => "create or replace function " + sig +
    " returns integer language sql immutable as $$ select " + body + " $$;";
  const digest = (reader: boolean) => sql("begin isolation level repeatable read read only;\n" +
    (reader ? "set local role ci_transport;\n" : "") +
    "set local search_path=pg_catalog;\n" + systemCatalogSQL + "\ncommit;");
  const witness = () => sql("select concat_ws(':',p.oid,p.proowner,coalesce(p.proacl::text,'DEFAULT')," +
    "(select count(*) from pg_catalog.pg_proc)) from pg_catalog.pg_proc p where p.oid='" +
    sig + "'::pg_catalog.regprocedure;");
  // Refuse a collision rather than replacing anybody else's fixture; the enclosing
  // suite additionally pins Docker to a freshly created, labelled, loopback-only container.
  if (sql("select to_regprocedure('" + sig + "') is null;") !== "t") throw Error("catalog fixture collision");
  sql(marker(1));
  try {
    const shape = witness(), baseline = digest(false);
    if (!/^\d+:\d+:.+:\d+$/.test(shape) || !/^[0-9a-f]{64}$/.test(baseline) ||
        digest(true) !== baseline) throw Error("catalog digest is not stable across readers");
    sql(marker(2));
    const changed = digest(true);
    if (witness() !== shape || !/^[0-9a-f]{64}$/.test(changed) || changed === baseline ||
        changed !== digest(false)) throw Error("same-shape routine drift was not isolated");
  } finally {
    sql("drop function " + sig + ";");
  }
}
