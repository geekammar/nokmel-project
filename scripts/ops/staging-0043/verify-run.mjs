// Fixed 0043 counterpart to the reviewed 0042 gate; preserve 0042 unchanged.
// Native platform provenance gate only. No DB client, DB credentials or artifacts.
// The guarded CLI separately recomputes the plan within its database transaction.
import { pathToFileURL } from "node:url";

const REPO = "geekammar/nokmel-project";
const REPO_ID = 1476948305;
const OWNER = 194697160;
const ENV = "nokmel-staging-migration-0043";
const WF = ".github/workflows/staging-0043.yml";
const SOURCE = "5514ad99b1b43bc061965e146f2f6119b4e47f6d";
const CI_ID = 434929661;
const SOURCE_CI = 51855715290;
const JOBS = ["catalog", "conversations", "managed-bot", "postgres", "verify"];
const FOUR_HOURS = 4 * 60 * 60 * 1000;
const numberId = (s) => typeof s === "string" && /^[1-9]\d{0,15}$/.test(s) && Number.isSafeInteger(Number(s));
const hex = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
class EvidenceError extends Error {}
function demand(ok, reason) { if (!ok) throw new EvidenceError(reason); }
const title = (op, inspect, plan, digest) => `0043 ${op} | inspect=${inspect || "none"} | plan=${plan || "none"} | digest=${digest || "none"}`;

// Called before any job is permitted to bind an Environment by name. Repeat the
// same definition check in the protected job; the native approval must name the
// very same numeric Environment object (not a newly created lookalike).
export async function verifyEnvironment(e, read) {
  const eid = e.GATE_ENVIRONMENT_ID;
  demand(e.GITHUB_EVENT_NAME === "workflow_dispatch" && e.GITHUB_REPOSITORY === REPO &&
    e.GITHUB_REPOSITORY_ID === String(REPO_ID) && e.GITHUB_REF === "refs/heads/main" &&
    e.GITHUB_REF_PROTECTED === "true" && e.GITHUB_ACTOR_ID === String(OWNER) &&
    e.GITHUB_RUN_ATTEMPT === "1" && /^[a-f0-9]{40}$/.test(e.GITHUB_SHA || "") &&
    e.GITHUB_WORKFLOW_SHA === e.GITHUB_SHA && numberId(eid) && e.RUNNER_DEBUG !== "1",
    "unprotected environment precheck context or missing repository pin");
  const env = await read("/environments/" + ENV);
  demand(env?.id === Number(eid) && env.name === ENV && env.can_admins_bypass === false &&
    env.deployment_branch_policy?.protected_branches === false &&
    env.deployment_branch_policy?.custom_branch_policies === true, "existing environment and custom policies");
  const rules = env.protection_rules;
  demand(Array.isArray(rules) && rules.every(r => ["required_reviewers", "branch_policy", "wait_timer"].includes(r?.type)) &&
    rules.filter(r => r.type === "branch_policy").length === 1 && rules.filter(r => r.type === "required_reviewers").length === 1 &&
    rules.filter(r => r.type === "wait_timer").every(r => r.wait_timer === 0), "reviewer and branch protection rules");
  const review = rules.find(r => r.type === "required_reviewers");
  demand(review.prevent_self_review === false && review.reviewers?.length === 1 &&
    review.reviewers[0]?.type === "User" && review.reviewers[0].reviewer?.type === "User" &&
    review.reviewers[0].reviewer?.id === OWNER, "sole named owner reviewer");
  const p = await read("/environments/" + ENV + "/deployment-branch-policies?per_page=100");
  demand(p?.total_count === 1 && p.branch_policies?.length === 1 &&
    p.branch_policies[0]?.type === "branch" && p.branch_policies[0]?.name === "main", "exact main-only branch policy");
  const main = await read("/branches/main");
  demand(main?.name === "main" && main.protected === true && main.commit?.sha === e.GITHUB_SHA, "protected main moved");
}

// Each path below is formed only from fixed constants, GitHub-owned metadata or
// strictly validated numeric IDs/SHAs. Never follow a run-supplied URL.
export async function verifyRun(e, read, now = Date.now) {
  const time = () => typeof now === "function" ? now() : now;
  const evidenceTimes = [];
  const requireFresh = () => {
    const current = time();
    for (const created of evidenceTimes) {
      const age = current - created;
      demand(Number.isFinite(age) && age >= 0 && age <= FOUR_HOURS, "prior evidence expired");
    }
  };
  const sha = e.GITHUB_SHA, id = e.GITHUB_RUN_ID, eid = e.GATE_ENVIRONMENT_ID;
  const op = e.GATE_OPERATION, inspect = e.GATE_INSPECT_RUN || "", plan = e.GATE_PLAN_RUN || "", digest = e.GATE_DIGEST || "";
  demand(e.GITHUB_ACTIONS === "true" && e.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    e.GITHUB_REPOSITORY === REPO && e.GITHUB_REPOSITORY_ID === String(REPO_ID) &&
    e.GITHUB_ACTOR_ID === String(OWNER) && e.GITHUB_REF === "refs/heads/main" &&
    e.GITHUB_REF_PROTECTED === "true" && e.GITHUB_RUN_ATTEMPT === "1" &&
    String(e.GITHUB_WORKFLOW_REF) === REPO + "/" + WF + "@refs/heads/main" &&
    /^[a-f0-9]{40}$/.test(sha || "") && sha === e.GITHUB_WORKFLOW_SHA &&
    numberId(id) && numberId(eid) && e.RUNNER_DEBUG !== "1", "runner context or native environment pin");
  demand((op === "inspect" && !inspect && !plan && !digest) ||
    (op === "plan" && numberId(inspect) && inspect !== id && !plan && !digest) ||
    (op === "apply" && !inspect && numberId(plan) && plan !== id && hex(digest)), "operation inputs");
  const api = (id) => "/actions/runs/" + id;
  const checkRun = (r, wantedId, event, head, path) => demand(r?.id === Number(wantedId) &&
    r.repository?.id === REPO_ID && r.head_repository?.id === REPO_ID &&
    r.event === event && r.head_sha === head && r.head_branch === "main" && r.path === path &&
    r.run_attempt === 1, "workflow identity, ref or attempt");
  const checkOwner = (r) => demand(r.actor?.id === OWNER && r.actor?.type === "User" &&
    r.triggering_actor?.id === OWNER && r.triggering_actor?.type === "User", "owner dispatch");
  const checkApproval = async (rid, comment) => {
    const a = await read(api(rid) + "/approvals");
    demand(Array.isArray(a) && a.length === 1 && a[0]?.state === "approved" &&
      a[0].user?.id === OWNER && a[0].user?.type === "User" &&
      a[0].environments?.length === 1 && a[0].environments[0]?.id === Number(eid) &&
      a[0].environments[0]?.name === ENV && a[0].environments[0]?.can_admins_bypass === false &&
      (comment === null || a[0].comment === comment), "native approval, environment or Apply comment");
  };
  const readJobs = async (rid) => {
    const data = await read(api(rid) + "/attempts/1/jobs?per_page=100");
    demand(Array.isArray(data?.jobs) && data.total_count === data.jobs.length &&
      data.jobs.length > 0 && data.jobs.length < 100 &&
      data.jobs.every(j => j.run_id === Number(rid) && j.run_attempt === 1), "job ownership/pagination");
    return data.jobs;
  };
  const verifyCI = async (rid, head) => {
    const r = await read(api(rid));
    checkRun(r, rid, "push", head, ".github/workflows/ci.yml");
    demand(r.workflow_id === CI_ID && r.name === "Foundation CI" && r.status === "completed" && r.conclusion === "success", "exact Foundation run");
    const jobs = await readJobs(rid);
    demand(jobs.length === 5 && jobs.every(j => j.head_sha === head && j.status === "completed" && j.conclusion === "success") &&
      JSON.stringify(jobs.map(j => j.name).sort()) === JSON.stringify(JOBS), "exact five Foundation jobs");
  };

  await verifyEnvironment(e, read);
  const run = await read(api(id));
  checkRun(run, id, "workflow_dispatch", sha, WF);
  checkOwner(run);
  evidenceTimes.push(Date.parse(run.created_at || ""));
  requireFresh();
  demand(Number.isSafeInteger(run.workflow_id) && run.workflow_id > 0 &&
    run.display_title === title(op, inspect, plan, digest), "dispatch title or workflow ID");
  await checkApproval(id, op === "apply" ? `APPLY 0043 ${plan} ${digest}` : null);
  await verifyCI(SOURCE_CI, SOURCE);
  const compare = await read("/compare/" + SOURCE + "..." + sha);
  demand(["identical", "ahead"].includes(compare?.status) && compare.merge_base_commit?.sha === SOURCE, "approved source ancestry");
  if (sha !== SOURCE) {
    const found = await read(`/actions/workflows/${CI_ID}/runs?event=push&branch=main&head_sha=${sha}&per_page=100`);
    demand(Array.isArray(found?.workflow_runs) && found.total_count === 1 && found.workflow_runs.length === 1 &&
      numberId(String(found.workflow_runs[0].id)), "unique Foundation run for operator");
    await verifyCI(found.workflow_runs[0].id, sha);
  }

  // Reconstruct the entire chain from GitHub-owned runs on this exact
  // workflow revision. A fresh Plan does not extend or replace its Inspect.
  const prior = async (rid, mode, child) => {
    const r = await read(api(rid));
    checkRun(r, rid, "workflow_dispatch", sha, WF);
    checkOwner(r);
    demand(r.workflow_id === run.workflow_id && r.status === "completed" && r.conclusion === "success", "prior operator run");
    const created = Date.parse(r.created_at || ""), childCreated = Date.parse(child.created_at || "");
    demand(Number.isFinite(created) && Number.isFinite(childCreated) &&
      (created < childCreated || (created === childCreated && r.id < child.id)), "prior evidence is not chronological");
    evidenceTimes.push(created);
    requireFresh();
    let inspectId = null;
    if (mode === "inspect") {
      demand(r.display_title === title("inspect", "", "", ""), "prior operation not inspect");
    } else {
      const mt = /^0043 plan \| inspect=([1-9]\d{0,15}) \| plan=none \| digest=none$/.exec(r.display_title || "");
      demand(mt && numberId(mt[1]) && mt[1] !== rid && mt[1] !== id, "prior operation not a linked plan");
      inspectId = mt[1];
    }
    await checkApproval(rid, null);
    const jobs = await readJobs(rid);
    const ok = jobs.filter(j => j.head_sha === sha && j.status === "completed" && j.conclusion === "success");
    const completedStep = (job, step) => ok.filter(j => j.name === job &&
      j.steps?.filter(s => s.name === step && s.status === "completed" && s.conclusion === "success").length === 1).length === 1;
    demand(completedStep("0043-environment-check", "Require an already configured protected environment"), "prior environment contract");
    demand(completedStep("0043-operator", "Validate native approval, both Foundation runs and prior protected evidence") &&
      completedStep("0043-operator", "Execute guarded Staging operator"), "prior protected execution not completed");
    if (mode === "plan") {
      demand(ok.length === 3 && jobs.length === 3 && completedStep("0043-plan-" + digest,
        "Publish platform-bound plan digest (no credentials or artifact)"), "protected Plan digest mismatch");
    } else {
      demand(ok.length === 2 && jobs.length <= 3 && jobs.every(j => ok.includes(j) ||
        (j.head_sha === sha && j.status === "completed" && j.conclusion === "skipped")), "unexpected Inspect evidence");
    }
    return { run: r, inspectId };
  };
  if (op === "plan") await prior(inspect, "inspect", run);
  if (op === "apply") {
    const linked = await prior(plan, "plan", run);
    await prior(linked.inspectId, "inspect", linked.run);
  }
  // Last provider-side check before the separate, narrowly scoped DB step.
  const main = await read("/branches/main");
  demand(main?.name === "main" && main.protected === true && main.commit?.sha === sha, "protected main moved");
  requireFresh();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const token = process.env.GATE_GITHUB_TOKEN;
    demand(token, "missing read-only GitHub token");
    const read = async path => {
      const response = await fetch("https://api.github.com/repos/" + REPO + path, {
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10" },
        redirect: "error", signal: AbortSignal.timeout(15000),
      });
      demand(response.ok, "GitHub evidence unavailable");
      return response.json();
    };
    if (process.argv.length === 3 && process.argv[2] === "--environment-only") await verifyEnvironment(process.env, read);
    else if (process.argv.length === 2) await verifyRun(process.env, read);
    else throw new Error("unsupported native verification mode");
    console.log("0043 native run evidence verified");
  } catch (error) {
    // Only our own constant diagnostic labels are printable; never provider responses/URLs.
    const reason = error instanceof EvidenceError ? error.message : "GitHub evidence unavailable";
    console.error("0043 gate refused: " + reason + "; no database step permitted");
    process.exitCode = 1;
  }
}
