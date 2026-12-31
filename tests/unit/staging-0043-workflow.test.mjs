import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { verifyEnvironment, verifyRun } from "../../scripts/ops/staging-0043/verify-run.mjs";

// All runs, jobs, approvals, clocks, digests and GitHub reads below are synthetic.
const repo = "geekammar/nokmel-project", repoId = 1476948305, owner = 194697160, envId = 42002;
const sha = "b".repeat(40), source = "5514ad99b1b43bc061965e146f2f6119b4e47f6d", digest = "a".repeat(64);
const epoch = Date.parse("2026-12-24T10:00:00Z"), role = { id: owner, type: "User" };
const workflow = ".github/workflows/staging-0043.yml", envName = "nokmel-staging-migration-0043";
const canonical = "/environments/" + envName;
function fixture(op = "apply") {
  const e = { GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REPOSITORY: repo,
    GITHUB_REPOSITORY_ID: String(repoId), GITHUB_REF: "refs/heads/main", GITHUB_REF_PROTECTED: "true",
    GITHUB_RUN_ID: "30003", GITHUB_RUN_ATTEMPT: "1", GITHUB_ACTOR_ID: String(owner),
    GITHUB_WORKFLOW_REF: repo + "/" + workflow + "@refs/heads/main", GITHUB_WORKFLOW_SHA: sha, GITHUB_SHA: sha,
    GATE_ENVIRONMENT_ID: String(envId), GATE_OPERATION: op,
    GATE_INSPECT_RUN: op === "plan" ? "30001" : "", GATE_PLAN_RUN: op === "apply" ? "30002" : "", GATE_DIGEST: op === "apply" ? digest : "" };
  const objects = new Map();
  const envRef = { id: envId, name: envName, can_admins_bypass: false };
  objects.set(canonical, { ...envRef, deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
    protection_rules: [{ type: "required_reviewers", prevent_self_review: false, reviewers: [{ type: "User", reviewer: role }] }, { type: "branch_policy" }] });
  objects.set(canonical + "/deployment-branch-policies?per_page=100", { total_count: 1, branch_policies: [{ type: "branch", name: "main" }] });
  objects.set("/branches/main", { name: "main", protected: true, commit: { sha } });
  objects.set("/compare/" + source + "..." + sha, { status: "ahead", merge_base_commit: { sha: source } });
  const title = (o,i,p,d) => "0043 " + o + " | inspect=" + (i || "none") + " | plan=" + (p || "none") + " | digest=" + (d || "none");
  function run(id, event, head, wfPath, wfId, display, comment, jobNames) {
    const prefix = "/actions/runs/" + id;
    objects.set(prefix, { id, event, head_sha: head, repository: { id: repoId }, head_repository: { id: repoId },
      head_branch: "main", path: wfPath, run_attempt: 1, workflow_id: wfId, actor: role, triggering_actor: role,
      name: event === "push" ? "Foundation CI" : "Isolated Staging migration 0043", display_title: display,
      created_at: new Date(epoch - 60_000).toISOString(), status: "completed", conclusion: "success" });
    objects.set(prefix + "/approvals", [{ state: "approved", user: role, environments: [{ ...envRef }], comment }]);
    objects.set(prefix + "/attempts/1/jobs?per_page=100", { total_count: jobNames.length, jobs: jobNames.map(name => ({
      name, run_id: id, run_attempt: 1, head_sha: head, status: "completed", conclusion: "success",
      steps: (name === "0043-operator" ? ["Validate native approval, both Foundation runs and prior protected evidence", "Execute guarded Staging operator"] :
        name === "0043-environment-check" ? ["Require an already configured protected environment"] :
        name.startsWith("0043-plan-") ? ["Publish platform-bound plan digest (no credentials or artifact)"] : [])
        .map(label => ({ name: label, status: "completed", conclusion: "success" })) })) });
  }
  const jobs = ["verify", "managed-bot", "catalog", "conversations", "postgres"];
  run(51855715290, "push", source, ".github/workflows/ci.yml", 434929661, "", "", jobs);
  run(12345, "push", sha, ".github/workflows/ci.yml", 434929661, "", "", jobs);
  objects.set("/actions/workflows/434929661/runs?event=push&branch=main&head_sha=" + sha + "&per_page=100",
    { total_count: 1, workflow_runs: [{ id: 12345 }] });
  run(30001,"workflow_dispatch",sha,workflow,7100,title("inspect","","",""),"",["0043-environment-check","0043-operator"]);
  run(30002,"workflow_dispatch",sha,workflow,7100,title("plan","30001","",""),"",["0043-environment-check","0043-operator","0043-plan-"+digest]);
  run(30003,"workflow_dispatch",sha,workflow,7100,title(op,e.GATE_INSPECT_RUN,e.GATE_PLAN_RUN,e.GATE_DIGEST),
    op === "apply" ? "APPLY 0043 30002 " + digest : "",[]);
  const read = async path => { if (!objects.has(path)) throw new Error("evidence unavailable"); return structuredClone(objects.get(path)); };
  return { e, objects, read };
}

describe("0043 native run gate without network or credentials", () => {
  it.each(["inspect","plan","apply"])("accepts the distinct %s evidence chain", async op => {
    const f = fixture(op); await expect(verifyRun(f.e, f.read, epoch)).resolves.toBeUndefined();
  });
  it.each(["missing","wrong-id","bypass","reviewer","reviewers","self-review","broad-branch","tag","wildcard","extra-branch","missing-pin"])(
    "rejects environment %s before any environment-bearing job is eligible", async change => {
      const f = fixture(), env = f.objects.get(canonical), policies = f.objects.get(canonical + "/deployment-branch-policies?per_page=100");
      if (change === "missing") f.objects.delete(canonical);
      if (change === "wrong-id") env.id++;
      if (change === "bypass") env.can_admins_bypass = true;
      if (change === "reviewer") env.protection_rules[0].reviewers[0].reviewer = {id:1000,type:"User"};
      if (change === "reviewers") env.protection_rules[0].reviewers.push({type:"Team",reviewer:{id:1}});
      if (change === "self-review") env.protection_rules[0].prevent_self_review = true;
      if (change === "broad-branch") env.deployment_branch_policy.protected_branches = true;
      if (change === "tag") policies.branch_policies[0].type = "tag";
      if (change === "wildcard") policies.branch_policies[0].name = "*";
      if (change === "extra-branch") policies.total_count++;
      if (change === "missing-pin") f.e.GATE_ENVIRONMENT_ID = "";
      await expect(verifyEnvironment(f.e, f.read)).rejects.toThrow();
    });
  it.each(["missing-review","wrong-env","wrong-comment","wrong-prior-owner","no-Plan-review","rewritten-plan","expired","future","failed-step","wrong-digest",
    "rerun","non-main","wrong-workflow","changed-sha","wrong-job","different-ci-run","missing-CI","extra-CI","fork","main-moved"])(
    "rejects Apply evidence: %s", async change => {
      const f = fixture(), run = "/actions/runs/", jobs = "/attempts/1/jobs?per_page=100",
        plan = f.objects.get(run + "30002"), approval = f.objects.get(run + "30003/approvals");
      if (change === "missing-review") approval.length = 0;
      if (change === "wrong-env") approval[0].environments[0].id++;
      if (change === "wrong-comment") approval[0].comment = "approved";
      if (change === "wrong-prior-owner") plan.triggering_actor = {id:42,type:"User"};
      if (change === "no-Plan-review") f.objects.get(run+"30002/approvals").length = 0;
      if (change === "rewritten-plan") plan.display_title = "0043 apply";
      if (change === "expired") plan.created_at = new Date(epoch - 4*3600000 - 1).toISOString();
      if (change === "future") plan.created_at = new Date(epoch + 1000).toISOString();
      if (change === "failed-step") f.objects.get(run+"30002"+jobs).jobs[1].steps[0].conclusion = "skipped";
      if (change === "wrong-digest") f.objects.get(run+"30002"+jobs).jobs[2].name = "0043-plan-"+"b".repeat(64);
      if (change === "rerun") plan.run_attempt = 2;
      if (change === "non-main") plan.head_branch = "release";
      if (change === "wrong-workflow") plan.workflow_id++;
      if (change === "changed-sha") plan.head_sha = source;
      if (change === "wrong-job") f.objects.get(run+"30002"+jobs).jobs[1].run_id = 30111;
      if (change === "different-ci-run") f.objects.get(run+"51855715290").workflow_id++;
      if (change === "missing-CI") f.objects.get(run+"12345"+jobs).jobs.pop();
      if (change === "extra-CI") f.objects.get(run+"12345"+jobs).total_count++;
      if (change === "fork") plan.head_repository = {id:1729};
      if (change === "main-moved") f.objects.get("/branches/main").commit.sha = source;
      await expect(verifyRun(f.e,f.read,epoch)).rejects.toThrow();
    });
  it.each(["deleted","stale","wrong-native-review","environment-replaced","operator-skipped","precheck-skipped",
    "other-workflow","other-sha","retried","renamed-inspect","inspect-after-plan","plan-after-apply","same-second-larger-id"])(
    "independently rejects the Apply chain when its original Inspect is %s", async change => {
      const f = fixture("apply"), base = "/actions/runs/", iid = base+"30001", pid = base+"30002", aid = base+"30003";
      const orig = f.objects.get(iid), plan = f.objects.get(pid), apply = f.objects.get(aid);
      if (change === "deleted") f.objects.delete(iid);
      if (change === "stale") orig.created_at = new Date(epoch - 4*3600000 - 1000).toISOString();
      if (change === "wrong-native-review") f.objects.get(iid+"/approvals")[0].state = "rejected";
      if (change === "environment-replaced") f.objects.get(iid+"/approvals")[0].environments[0].id++;
      const previousJobs = f.objects.get(iid+"/attempts/1/jobs?per_page=100").jobs;
      if (change === "operator-skipped") previousJobs[1].steps[1].conclusion = "skipped";
      if (change === "precheck-skipped") previousJobs[0].steps[0].conclusion = "skipped";
      if (change === "other-workflow") orig.workflow_id++;
      if (change === "other-sha") orig.head_sha = source;
      if (change === "retried") orig.run_attempt = 2;
      if (change === "renamed-inspect") orig.display_title = plan.display_title;
      if (change === "inspect-after-plan") orig.created_at = new Date(Date.parse(plan.created_at)+1000).toISOString();
      if (change === "plan-after-apply") plan.created_at = new Date(Date.parse(apply.created_at)+1000).toISOString();
      if (change === "same-second-larger-id") {
        plan.display_title = plan.display_title.replace("30001","30004");
        f.objects.set(base+"30004", { ...orig, id: 30004 });
      }
      await expect(verifyRun(f.e,f.read,epoch)).rejects.toThrow();
    });
  it.each(["environment", "workflow", "approval", "prior-plan", "source-ci", "prior-inspect"])(
    "does not accept valid 0042 provenance as 0043 %s", async part => {
      const f=fixture(), run="/actions/runs/";
      if (part==="environment") f.objects.get(canonical).name="nokmel-staging-migration-0042";
      if (part==="workflow") f.e.GITHUB_WORKFLOW_REF=repo+"/.github/workflows/staging-0042.yml@refs/heads/main";
      if (part==="approval") f.objects.get(run+"30003/approvals")[0].comment="APPLY 0042 30002 "+digest;
      if (part==="prior-plan") f.objects.get(run+"30002").path=".github/workflows/staging-0042.yml";
      if (part==="source-ci") f.objects.get(run+"51855715290").head_sha="4c561cdf99fa3f7ae4bb9980ee4049c543145cd2";
      if (part==="prior-inspect") f.objects.get(run+"30001").display_title="0042 inspect | inspect=none | plan=none | digest=none";
      await expect(verifyRun(f.e,f.read,epoch)).rejects.toThrow();
    });
  it("rejects a recent Plan when its original Inspect reaches expiry during the final evidence check", async () => {
    const f = fixture(), old = f.objects.get("/actions/runs/30001");
    old.created_at = new Date(epoch-4*3600000+1000).toISOString();
    let completed = false;
    const reader = async path => {
      const value = await f.read(path);
      if (path === "/actions/runs/30001/attempts/1/jobs?per_page=100") completed = true;
      return value;
    };
    await expect(verifyRun(f.e,reader,() => completed ? epoch+2000 : epoch)).rejects.toThrow("prior evidence expired");
  });
  it("rechecks prior plan age after API evidence gathering", async () => {
    const f = fixture(); let calls = 0;
    await expect(verifyRun(f.e, f.read, () => calls++ ? epoch + 4*3600000 : epoch)).rejects.toThrow("prior evidence expired");
  });
  it("ignores no unexpected plan/digest fields on Inspect", async () => {
    const f = fixture("inspect"); f.e.GATE_DIGEST = digest;
    await expect(verifyRun(f.e,f.read,epoch)).rejects.toThrow("operation inputs");
  });
});

it("isolates DB credentials to the one guarded dispatch-only operation and uses the shared migration lock", () => {
  const yaml = readFileSync(new URL("../../.github/workflows/staging-0043.yml", import.meta.url), "utf8");
  const pre = yaml.slice(yaml.indexOf("  environment-check:"), yaml.indexOf("  operator:"));
  const cli = yaml.slice(yaml.indexOf("      - name: Execute guarded Staging operator"), yaml.indexOf("      - name: Validate actionable Plan output"));
  expect(yaml).toContain("workflow_dispatch:");
  expect(yaml).not.toMatch(/^\s*(?:pull_request(?:_target)?|push|schedule|workflow_run|workflow_call):/m);
  expect(yaml).toContain("group: nokmel-isolated-staging-database-migration");
  expect(yaml).toContain("cancel-in-progress: false");
  expect(pre).not.toMatch(/^\s*environment:|secrets\./m);
  expect(yaml).toContain("needs: environment-check");
  expect(yaml).toContain("needs.environment-check.outputs.name");
  expect(yaml.replace(cli, "")).not.toContain("secrets.");
  expect(cli).toContain("node scripts/ops/staging-0042/run-0043.mts");
  expect(cli.match(/secrets\.NOKMEL_STAGE_0043_/g)).toHaveLength(5);
  expect(yaml).not.toContain("download-artifact");
  expect(yaml).not.toContain("secrets.NOKMEL_STAGE_0042_");
  expect(yaml).toContain("nokmel-staging-migration-0043");
  expect(yaml).toContain("vars.NOKMEL_STAGE_0043_ENVIRONMENT_ID");
  expect(yaml).toContain("ref: "+source);
  expect(yaml).toContain("0043_staging_cod_neon_guard.sql");
  expect(yaml).toContain("98a99dcbe6bdedb883e1e36ed25448d8d9e2393df4a8fe05f471d94bece5890f");
  expect(yaml).not.toContain("node scripts/ops/staging-0042/run.mts");
  for (const line of yaml.split("\n").filter(l => /^\s*- uses:|^\s*uses:/.test(l))) {
    expect(line).toMatch(/@[0-9a-f]{40}(?: |$)/);
  }
});
