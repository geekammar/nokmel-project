// Discovery-only UI orchestration. All authorization and provider checks remain
// in the existing server endpoint; no provider credentials enter the browser.
export type ManagerPurpose = "storefront" | "merchant";
type Request = { action: "status" | "preflight" | "plan" | "apply"; purpose: ManagerPurpose;
  mode?: "register"; nonce?: string; digest?: string; confirmation?: string };
type Response = { status: string; sha: string; purpose?: ManagerPurpose; mode?: string;
  webhook?: string; nonce?: string; digest?: string; confirmation?: string;
  last?: null | { operation: string; outcome: string; release: string } };

export async function setupDiscoveryManagers(
  request: (input: Request) => Promise<Response>,
  onVerified: (purpose: ManagerPurpose) => void,
) {
  const purposes = ["storefront", "merchant"] as const;
  const checks = [];
  // Check both before the first mutation; never retry an uncertain write.
  for (const purpose of purposes) {
    const status = await request({ action: "status", purpose });
    const observed = await request({ action: "preflight", mode: "register", purpose });
    if (status.status !== "recorded" || observed.status !== "observed" ||
        observed.purpose !== purpose || observed.mode !== "register" ||
        status.sha !== observed.sha || !["expected", "unset"].includes(observed.webhook ?? "") ||
        (checks.length && checks[0].sha !== observed.sha)) throw new Error("manager_setup_conflict");
    const current = status.last?.release === status.sha ? status.last : null;
    if (current?.outcome === "claimed_outcome_unknown") throw new Error("manager_setup_uncertain");
    checks.push({ purpose, sha: observed.sha,
      verified: observed.webhook === "expected" && current?.operation === "register" && current.outcome === "verified" });
  }
  for (const { purpose, sha, verified } of checks) {
    if (!verified) {
      const plan = await request({ action: "plan", mode: "register", purpose });
      if (plan.status !== "planned" || plan.mode !== "register" || plan.purpose !== purpose ||
          plan.sha !== sha || !plan.nonce || !plan.digest || !plan.confirmation) throw new Error("manager_setup_conflict");
      const result = await request({ action: "apply", mode: "register", purpose,
        nonce: plan.nonce, digest: plan.digest, confirmation: plan.confirmation });
      if (result.status !== "verified" || result.mode !== "register" || result.purpose !== purpose ||
          result.sha !== sha || result.webhook !== "expected") throw new Error("manager_setup_uncertain");
    }
    onVerified(purpose);
  }
}
