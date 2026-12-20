/** A public build identifier only, never a credential or account value. */
export function deploymentRevision(): string | null {
  const candidate = process.env.RENDER_GIT_COMMIT
    ?? process.env.VERCEL_GIT_COMMIT_SHA
    ?? process.env.BUILD_SHA;
  return candidate && /^[a-f0-9]{40}$/i.test(candidate) ? candidate.toLowerCase() : null;
}
