import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { requireSystemCatalogs } from "../../scripts/ops/staging-cod/permit.mjs";
import { isolationBoundarySQL,operatorRoleCheckSQL } from "../../scripts/ops/staging-cod/role.mjs";
import { systemCatalogHashes } from "../../scripts/ops/staging-cod/neon-system-catalog.mjs";

const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
test("0043 pins the immutable 0042 source and revises only the reviewed authorization expressions",()=>{
  const original=readFileSync("drizzle/0042_staging_cod_permits.sql","utf8");
  expect(hash(original)).toBe("dd92e16ff9f328424f8c703cf58f540714e04ebe8b58302b6d9f819215e77be2");
  const body=original.split("AS $op$")[1].split("$op$;")[0];
  const migration=readFileSync("drizzle/0043_staging_cod_neon_guard.sql","utf8");
  const old=migration.split("$old$")[1],next=migration.split("$guard$")[1];
  expect(next).toBe("NOT "+isolationBoundarySQL);
  expect(operatorRoleCheckSQL).toContain(isolationBoundarySQL);
  expect(body.split(old)).toHaveLength(2);
  const reviewed=body.replace(old,next).replaceAll("ns.nspname NOT LIKE 'pg_%'","left(ns.nspname,3)<>'pg_'");
  expect(reviewed.slice(reviewed.indexOf("    planning :="))).toBe(body.slice(body.indexOf("    planning :=")));
  expect(hash(reviewed)).toBe("e2618ce7de3ff0b954f283b93ef3c285424970f1f6aba4a48992898270cc911a");
  expect(migration).toContain(hash(reviewed));expect(operatorRoleCheckSQL).toContain(hash(reviewed));
});

test("two distinct independently pinned catalogs are rechecked per transaction; no local caching",async()=>{
  const probe=vi.fn(async(db:keyof typeof systemCatalogHashes)=>systemCatalogHashes[db]);
  await requireSystemCatalogs(probe);await requireSystemCatalogs(probe);
  expect(probe.mock.calls.flat()).toEqual(["postgres","template1","postgres","template1"]);
});
test.each(["missing","mismatch","swapped","unreadable","stale"] as const)(
  "fail closed on %s system-catalog proof",async kind=>{
    let calls=0;
    await expect(requireSystemCatalogs(async db=>{
      if(kind==="unreadable")throw Error("unavailable");
      if(kind==="missing")return undefined;
      if(kind==="swapped")return systemCatalogHashes[db==="postgres"?"template1":"postgres"];
      if(kind==="mismatch"&&db==="template1")return "b".repeat(64);
      return systemCatalogHashes[db];
    },()=>++calls===1?0:kind==="stale"?10_001:100)).rejects.toThrow();
  });

test("freshness still applies after a slow Founder recheck immediately before SQL",async()=>{
  let elapsed=0;
  const requireFresh=await requireSystemCatalogs(async db=>systemCatalogHashes[db],()=>elapsed);
  elapsed=10_001;expect(requireFresh).toThrow();
});
