import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  STAGING,
  assertCandidate,
  assertHealth,
  assertReleaseContext,
  assertRollbackCandidate,
  buildDeploymentRequest,
  promoteToAlias,
  selectFiles,
} from "../../scripts/deploy-rebuild-staging.mjs";

const sha = "81baca054906cb1cbf58c007802b2734b5e56b35";
const env = {
  GITHUB_REPOSITORY: "geekammar/nokmel-project",
  GITHUB_EVENT_NAME: "push",
  GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: sha,
};
const candidate = {
  id: "dpl_Example123",
  readyState: "READY",
  projectId: STAGING.projectId,
  target: null,
  url: "nokmel-rebuild-staging-abc123xyz-ammarjab.vercel.app",
  meta: { githubCommitSha: sha },
};
const previous = {
  id: "dpl_Previous456",
  readyState: "READY",
  projectId: STAGING.projectId,
  target: null,
};

function fakeVercel(initialAlias: string, { applyRestore = true } = {}) {
  const state: {
    alias: string;
    deployments: Record<string, typeof previous>;
    posts: Array<{ deploymentId: string; alias: string }>;
  } = {
    alias: initialAlias,
    deployments: { [previous.id]: previous },
    posts: [],
  };
  const api = async (path: string, payload?: { alias: string }) => {
    if (path === `/v4/aliases/${STAGING.alias}`) {
      return {
        alias: STAGING.alias,
        projectId: STAGING.projectId,
        deploymentId: state.alias,
      };
    }
    if (path.startsWith("/v13/deployments/")) {
      const id = path.split("/").at(-1) ?? "";
      const deployment = state.deployments[id];
      if (!deployment) throw new Error(`Request failed with HTTP 404 for ${id}`);
      return deployment;
    }
    const match = path.match(/^\/v2\/deployments\/(dpl_[A-Za-z0-9]+)\/aliases$/);
    if (match) {
      state.posts.push({ deploymentId: match[1], alias: payload?.alias ?? "" });
      if (match[1] !== previous.id || applyRestore) state.alias = match[1];
      return { ok: true };
    }
    throw new Error(`Unexpected Vercel request ${path}`);
  };
  return { api, state };
}

describe("rebuild Staging publisher", () => {
  it("targets only the protected Staging QA alias in the Staging project", () => {
    expect(STAGING).toMatchObject({
      branch: "main",
      projectName: "nokmel-rebuild-staging",
      alias: "nokmel-rebuild-qa-ammarjab.vercel.app",
    });
    expect(STAGING.alias).not.toBe("nokmel-rebuild-staging.vercel.app");
  });

  it("accepts only a push of the checked-out main SHA", () => {
    expect(assertReleaseContext(env, sha)).toBe(sha);
    for (const bad of [
      { ...env, GITHUB_REF: "refs/heads/fix/managed-bot-return-link" },
      { ...env, GITHUB_EVENT_NAME: "pull_request" },
      { ...env, GITHUB_REPOSITORY: "someone/fork" },
      { ...env, GITHUB_SHA: "81baca0" },
    ]) {
      expect(() => assertReleaseContext(bad, sha)).toThrow("Unexpected release checkout");
    }
    expect(() => assertReleaseContext(env, "0".repeat(40))).toThrow();
  });

  it("creates a Preview request pinned to the merged SHA", () => {
    const request = buildDeploymentRequest(sha, []);
    expect(request).not.toHaveProperty("target");
    expect(request.gitMetadata).toEqual({
      commitSha: sha,
      commitRef: "main",
      remoteUrl: "https://github.com/geekammar/nokmel-project",
    });
  });

  it("uploads app sources only", () => {
    expect(selectFiles([
      "package.json", "src/app/page.tsx", "public/favicon.ico", "drizzle/0001_a.sql",
      "drizzle/meta/_journal.json", ".env.example", "docs/x.md", "tests/unit/a.test.ts",
      ".github/workflows/ci.yml", "scripts/migrate.ts",
    ])).toEqual(["package.json", "src/app/page.tsx", "public/favicon.ico", "drizzle/0001_a.sql"]);
  });

  it("rejects production, foreign projects, wrong SHAs and unexpected hosts", () => {
    expect(assertCandidate(candidate, sha)).toBe(candidate.url);
    for (const bad of [
      { ...candidate, target: "production" },
      { ...candidate, projectId: "prj_other" },
      { ...candidate, readyState: "ERROR" },
      { ...candidate, meta: { githubCommitSha: "0".repeat(40) } },
      { ...candidate, url: "nokmel-rebuild-staging.vercel.app" },
      { ...candidate, url: "evil-abc-ammarjab.vercel.app" },
    ]) {
      expect(() => assertCandidate(bad, sha)).toThrow();
    }
  });

  it("restores only a ready Preview deployment from the Staging project", () => {
    expect(assertRollbackCandidate(previous)).toBe(previous.id);
    for (const bad of [
      { ...previous, target: "production" },
      { ...previous, projectId: "prj_other" },
      { ...previous, readyState: "ERROR" },
    ]) {
      expect(() => assertRollbackCandidate(bad)).toThrow();
    }
  });

  it("requires health to report the full merged SHA", () => {
    expect(() => assertHealth({ status: "ok", sha }, sha)).not.toThrow();
    expect(() => assertHealth({ status: "ok", sha: sha.slice(0, 7) }, sha)).toThrow();
    expect(() => assertHealth({ status: "ok", sha: "22f8b6806334c3d5ee0df14687827109c09e8cf3" }, sha)).toThrow();
  });

  it("moves the QA alias only after the candidate and health checks pass", async () => {
    const { api, state } = fakeVercel(previous.id);
    await promoteToAlias({
      id: candidate.id,
      sha,
      api,
      health: async () => ({ status: "ok", sha }),
      sleepFn: async () => {},
      log: () => {},
    });
    expect(state.posts).toEqual([{ deploymentId: candidate.id, alias: STAGING.alias }]);
    expect(state.alias).toBe(candidate.id);
  });

  it("fails and preserves a different alias target even when health reports the expected SHA", async () => {
    const { api, state } = fakeVercel(previous.id);
    const other = "dpl_Other789";
    const promotePath = `/v2/deployments/${candidate.id}/aliases`;
    const logs: string[] = [];

    await expect(promoteToAlias({
      id: candidate.id,
      sha,
      api: async (path: string, payload?: { alias: string }) => {
        const result = await api(path, payload);
        if (path === promotePath) state.alias = other;
        return result;
      },
      health: async () => ({ status: "ok", sha }),
      sleepFn: async () => {},
      log: (line) => logs.push(line),
    })).rejects.toThrow(`QA alias points to ${other}`);

    expect(state.alias).toBe(other);
    expect(state.posts).toEqual([{ deploymentId: candidate.id, alias: STAGING.alias }]);
    expect(logs.join("\n")).toContain(`QA alias moved to ${other}; leaving it unchanged`);
  });

  it("retries until the alias read-back shows the candidate before accepting health", async () => {
    const { api, state } = fakeVercel(previous.id);
    const promotePath = `/v2/deployments/${candidate.id}/aliases`;
    let promoted = false;
    let staleReads = 0;

    await promoteToAlias({
      id: candidate.id,
      sha,
      api: async (path: string, payload?: { alias: string }) => {
        if (path === `/v4/aliases/${STAGING.alias}` && promoted && staleReads < 2) {
          staleReads += 1;
          return {
            alias: STAGING.alias,
            projectId: STAGING.projectId,
            deploymentId: previous.id,
          };
        }
        const result = await api(path, payload);
        if (path === promotePath) promoted = true;
        return result;
      },
      health: async () => ({ status: "ok", sha }),
      sleepFn: async () => {},
      log: () => {},
    });

    expect(staleReads).toBe(2);
    expect(state.alias).toBe(candidate.id);
    expect(state.posts).toEqual([{ deploymentId: candidate.id, alias: STAGING.alias }]);
  });

  it("restores the previous QA alias after final verification fails, then fails the run", async () => {
    const { api, state } = fakeVercel(previous.id);
    const logs: string[] = [];
    await expect(promoteToAlias({
      id: candidate.id,
      sha,
      api,
      health: async () => ({ status: "ok", sha: "0".repeat(40) }),
      sleepFn: async () => {},
      log: (line) => logs.push(line),
    })).rejects.toThrow("Health check did not confirm the merged SHA");
    expect(state.posts).toEqual([
      { deploymentId: candidate.id, alias: STAGING.alias },
      { deploymentId: previous.id, alias: STAGING.alias },
    ]);
    expect(state.alias).toBe(previous.id);
    expect(logs.join("\n")).toContain(`Restored previous QA alias ${previous.id}`);
    expect(logs.join("\n")).toContain("the run remains failed");
  });

  it("leaves a newer or manual QA alias move in place before restoring", async () => {
    const { api, state } = fakeVercel(previous.id);
    const newer = "dpl_Newer789";
    const logs: string[] = [];
    await expect(promoteToAlias({
      id: candidate.id,
      sha,
      api,
      health: async () => {
        state.alias = newer;
        return { status: "ok", sha: "0".repeat(40) };
      },
      sleepFn: async () => {},
      log: (line) => logs.push(line),
    })).rejects.toThrow(`QA alias points to ${newer}`);
    expect(state.alias).toBe(newer);
    expect(state.posts).toEqual([{ deploymentId: candidate.id, alias: STAGING.alias }]);
    expect(logs.join("\n")).toContain(`QA alias moved to ${newer}; leaving it unchanged`);
  });

  it.each([true, false])("reconciles an unconfirmed move (applied: %s)", async (applied) => {
    const { api, state } = fakeVercel(previous.id);
    const promotePath = `/v2/deployments/${candidate.id}/aliases`;

    await expect(promoteToAlias({
      id: candidate.id,
      sha,
      api: async (path: string, payload?: { alias: string }) => {
        if (path === promotePath) {
          if (applied) await api(path, payload);
          throw new Error("Lost promotion response");
        }
        return api(path, payload);
      },
      health: async () => { throw new Error("Unexpected health check"); },
      sleepFn: async () => {},
      log: () => {},
    })).rejects.toThrow("Lost promotion response");

    expect(state.alias).toBe(previous.id);
    expect(state.posts.map(({ deploymentId }) => deploymentId)).toEqual(
      applied ? [candidate.id, previous.id] : [],
    );
  });

  it("preserves a QA alias moved while the previous deployment is being checked", async () => {
    const { api, state } = fakeVercel(previous.id);
    const newer = "dpl_Newer789";

    await expect(promoteToAlias({
      id: candidate.id,
      sha,
      api: async (path: string, payload?: { alias: string }) => {
        const response = await api(path, payload);
        if (path === `/v13/deployments/${previous.id}`) state.alias = newer;
        return response;
      },
      health: async () => ({ status: "ok", sha: "0".repeat(40) }),
      sleepFn: async () => {},
      log: () => {},
    })).rejects.toThrow("Health check did not confirm the merged SHA");

    expect(state.alias).toBe(newer);
    expect(state.posts.map(({ deploymentId }) => deploymentId)).toEqual([candidate.id]);
  });

  it("does not overwrite the QA alias with a previous deployment that is no longer ready", async () => {
    const { api, state } = fakeVercel(previous.id);
    state.deployments[previous.id] = { ...previous, readyState: "ERROR" };
    const logs: string[] = [];
    await expect(promoteToAlias({
      id: candidate.id,
      sha,
      api,
      health: async () => ({ status: "ok", sha: "0".repeat(40) }),
      sleepFn: async () => {},
      log: (line) => logs.push(line),
    })).rejects.toThrow("Health check did not confirm the merged SHA");
    expect(state.alias).toBe(candidate.id);
    expect(state.posts).toEqual([{ deploymentId: candidate.id, alias: STAGING.alias }]);
    expect(logs.join("\n")).toContain(`Previous QA deployment ${previous.id} is not reusable`);
  });

  it("fails the run when the restored alias cannot be verified by read-back", async () => {
    const { api, state } = fakeVercel(previous.id, { applyRestore: false });
    await expect(promoteToAlias({
      id: candidate.id,
      sha,
      api,
      health: async () => ({ status: "ok", sha: "0".repeat(40) }),
      sleepFn: async () => {},
      log: () => {},
    })).rejects.toThrow("QA alias restore failed");
    expect(state.alias).toBe(candidate.id);
    expect(state.posts).toEqual([
      { deploymentId: candidate.id, alias: STAGING.alias },
      { deploymentId: previous.id, alias: STAGING.alias },
    ]);
  });

  it("runs only after all CI jobs on main pushes with the Staging environment", () => {
    const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
    const job = workflow.slice(workflow.indexOf("  deploy-rebuild-staging:"));
    expect(job).toContain("if: github.event_name == 'push' && github.ref == 'refs/heads/main'");
    expect(job).toContain("needs: [verify, postgres, catalog, managed-bot, conversations]");
    expect(job).toContain("environment: rebuild-staging");
    expect(job).toContain("node scripts/deploy-rebuild-staging.mjs");
    expect(job).not.toMatch(/--prod|target:\s*production|PRODUCTION/i);
  });
});
