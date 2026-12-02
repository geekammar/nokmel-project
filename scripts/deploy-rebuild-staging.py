"""Publish the verified rebuild branch to its protected Vercel QA alias."""
import base64
import json
import os
import re
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

PROJECT = "prj_HZtTmbxWTmUmd0SWvJNmDexJedCV"
NAME = "nokmel-rebuild-staging"
ALIAS = "nokmel-rebuild-qa-ammarjab.vercel.app"
BRANCH = "fix/managed-bot-return-link"
REPO = "https://github.com/geekammar/nokmel-project"
TEAM_QUERY = "?teamId=team_1QNXCLOaOhxu3qgGhqSn7APK"
ROOT_FILES = {
    ".gitignore", ".node-version", "drizzle.config.ts", "eslint.config.mjs",
    "next.config.ts", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
    "tsconfig.json",
}


class RejectRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


HTTP = build_opener(RejectRedirects())


def request(url, headers, payload=None):
    data = None if payload is None else json.dumps(payload).encode()
    try:
        with HTTP.open(Request(url, data=data, headers=headers), timeout=45) as response:
            return json.load(response)
    except HTTPError as error:
        raise SystemExit(f"Request failed with HTTP {error.code}") from None


def git(*args):
    return subprocess.check_output(["git", *args])


def deploy():
    sha = os.environ["GITHUB_SHA"]
    if (os.environ["GITHUB_REPOSITORY"] != "geekammar/nokmel-project"
            or os.environ["GITHUB_REF"] != f"refs/heads/{BRANCH}"
            or not re.fullmatch(r"[0-9a-f]{40}", sha)
            or git("rev-parse", "HEAD").decode().strip() != sha):
        raise SystemExit("Unexpected release checkout")
    token, bypass = os.getenv("VERCEL_TOKEN"), os.getenv("VERCEL_BYPASS")
    if not token or not bypass:
        raise SystemExit("Configure VERCEL_STAGING_TOKEN and VERCEL_STAGING_BYPASS in rebuild-staging")
    api_headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    health_headers = {"x-vercel-protection-bypass": bypass}

    def api(path, payload=None):
        return request("https://api.vercel.com" + path + TEAM_QUERY, api_headers, payload)

    def is_branch_head():
        line = git("ls-remote", "origin", f"refs/heads/{BRANCH}").decode()
        return line.split("\t", maxsplit=1)[0] == sha

    if not is_branch_head():
        print("Superseded by a newer branch head")
        return
    files = []
    for path in git("ls-tree", "-r", "--name-only", sha).decode().splitlines():
        if path in ROOT_FILES or path.startswith(("src/", "public/")) or re.fullmatch(r"drizzle/[^/]+\.sql", path):
            files.append({"file": path, "encoding": "base64", "data":
                          base64.b64encode(git("show", f"{sha}:{path}")).decode()})
    deployment = api("/v13/deployments", {
        "name": NAME, "project": PROJECT, "files": files,
        "gitMetadata": {"commitSha": sha, "commitRef": BRANCH, "remoteUrl": REPO},
        "meta": {"githubCommitSha": sha, "githubCommitRef": BRANCH},
    })
    deployment_id = deployment["id"]
    if not re.fullmatch(r"dpl_[a-zA-Z0-9]+", deployment_id):
        raise SystemExit("Unexpected Vercel deployment identity")
    for _ in range(60):
        deployment = api(f"/v13/deployments/{deployment_id}")
        state = deployment["readyState"]
        if state == "READY":
            break
        if state in {"ERROR", "CANCELED"}:
            raise SystemExit(f"Vercel deployment ended with {state}")
        time.sleep(8)
    else:
        raise SystemExit("Vercel deployment timed out")
    host = deployment["url"]
    if (deployment.get("projectId") != PROJECT or deployment.get("target") == "production"
            or not re.fullmatch(r"nokmel-rebuild-staging-[a-z0-9]+-ammarjab\.vercel\.app", host)):
        raise SystemExit("Unexpected Vercel project, target or host")

    def verify_health(hostname):
        data = request(f"https://{hostname}/api/healthz", health_headers)
        if data.get("status") != "ok" or data.get("sha") != sha:
            raise SystemExit("Health check did not confirm the merged SHA")

    verify_health(host)
    if not is_branch_head():
        print("Superseded during the deployment build")
        return
    api(f"/v2/deployments/{deployment_id}/aliases", {"alias": ALIAS})
    verify_health(ALIAS)
    print(f"Rebuild Staging verified at {sha}")


if __name__ == "__main__":
    deploy()
