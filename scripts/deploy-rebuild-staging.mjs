// Publish a verified main merge to the protected Rebuild Staging QA alias.
// Preview target only: never production, never migrations, never Telegram setup.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const STAGING = Object.freeze({
  repository: "geekammar/nokmel-project",
  remoteUrl: "https://github.com/geekammar/nokmel-project",
  branch: "main",
  projectId: "prj_HZtTmbxWTmUmd0SWvJNmDexJedCV",
  projectName: "nokmel-rebuild-staging",
  teamId: "team_1QNXCLOaOhxu3qgGhqSn7APK",
  alias: "nokmel-rebuild-qa-ammarjab.vercel.app",
});

const ROOT_FILES = new Set([
  ".gitignore", ".node-version", "drizzle.config.ts", "eslint.config.mjs",
  "next.config.ts", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
  "tsconfig.json",
]);
const SHA = /^[0-9a-f]{40}$/;
const CANDIDATE_HOST = /^nokmel-rebuild-staging-[a-z0-9]+-ammarjab\.vercel\.app$/;

export function assertReleaseContext(env, checkoutSha) {
  const sha = env.GITHUB_SHA ?? "";
  if (
    env.GITHUB_REPOSITORY !== STAGING.repository ||
    env.GITHUB_EVENT_NAME !== "push" ||
    env.GITHUB_REF !== `refs/heads/${STAGING.branch}` ||
    !SHA.test(sha) ||
    checkoutSha !== sha
  ) {
    throw new Error("Unexpected release checkout");
  }
  return sha;
}

export function selectFiles(paths) {
  return paths.filter((path) =>
    ROOT_FILES.has(path) ||
    path.startsWith("src/") ||
    path.startsWith("public/") ||
    /^drizzle\/[^/]+\.sql$/.test(path),
  );
}

export function buildDeploymentRequest(sha, files) {
  // No `target`: Vercel creates a Preview deployment that uses Preview env only.
  return {
    name: STAGING.projectName,
    project: STAGING.projectId,
    files,
    gitMetadata: { commitSha: sha, commitRef: STAGING.branch, remoteUrl: STAGING.remoteUrl },
    meta: { githubCommitSha: sha, githubCommitRef: STAGING.branch },
  };
}

export function assertCandidate(deployment, sha) {
  if (
    !/^dpl_[A-Za-z0-9]+$/.test(deployment.id ?? "") ||
    deployment.readyState !== "READY" ||
    deployment.projectId !== STAGING.projectId ||
    (deployment.target ?? null) !== null ||
    deployment.meta?.githubCommitSha !== sha ||
    !CANDIDATE_HOST.test(deployment.url ?? "")
  ) {
    throw new Error("Unexpected Vercel project, target, SHA or host");
  }
  return deployment.url;
}

export function assertHealth(body, sha) {
  if (body?.status !== "ok" || body?.sha !== sha) {
    throw new Error("Health check did not confirm the merged SHA");
  }
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

async function getJson(url, headers, init = {}) {
  const response = await fetch(url, { ...init, headers, redirect: "manual" });
  if (!response.ok) throw new Error(`Request failed with HTTP ${response.status}`);
  return response.json();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function main(env = process.env) {
  const sha = assertReleaseContext(env, git("rev-parse", "HEAD").trim());
  const token = env.VERCEL_TOKEN;
  const bypass = env.VERCEL_BYPASS;
  if (!token || !bypass) {
    throw new Error("Configure VERCEL_STAGING_TOKEN and VERCEL_STAGING_BYPASS in rebuild-staging");
  }
  const apiHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const api = (path, payload) => getJson(
    `https://api.vercel.com${path}?teamId=${STAGING.teamId}`,
    apiHeaders,
    payload === undefined ? {} : { method: "POST", body: JSON.stringify(payload) },
  );
  const health = (host) =>
    getJson(`https://${host}/api/healthz`, { "x-vercel-protection-bypass": bypass });
  const isBranchHead = () =>
    git("ls-remote", "origin", `refs/heads/${STAGING.branch}`).split("\t")[0] === sha;

  if (!isBranchHead()) {
    console.log("Superseded by a newer main head");
    return;
  }
  const paths = selectFiles(git("ls-tree", "-r", "--name-only", sha).split("\n").filter(Boolean));
  const files = paths.map((file) => ({
    file,
    encoding: "base64",
    data: execFileSync("git", ["show", `${sha}:${file}`]).toString("base64"),
  }));
  let deployment = await api("/v13/deployments", buildDeploymentRequest(sha, files));
  const id = deployment.id;
  for (let attempt = 0; deployment.readyState !== "READY"; attempt += 1) {
    if (["ERROR", "CANCELED"].includes(deployment.readyState)) {
      throw new Error(`Vercel deployment ${id} ended with ${deployment.readyState}`);
    }
    if (attempt >= 75) throw new Error(`Vercel deployment ${id} timed out`);
    await sleep(8000);
    deployment = await api(`/v13/deployments/${id}`);
  }
  const host = assertCandidate(deployment, sha);
  assertHealth(await health(host), sha);
  console.log(`Candidate ${id} verified at ${sha}`);

  if (!isBranchHead()) {
    console.log("Superseded during the deployment build; QA alias unchanged");
    return;
  }
  await api(`/v2/deployments/${id}/aliases`, { alias: STAGING.alias });
  for (let attempt = 0; ; attempt += 1) {
    try {
      assertHealth(await health(STAGING.alias), sha);
      break;
    } catch (error) {
      if (attempt >= 5) throw error;
      await sleep(5000);
    }
  }
  console.log(`Rebuild Staging QA alias verified at ${sha} (${id})`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
