import { deploymentRevision } from "@/shared/deployment-revision";

export function GET() {
  return Response.json(
    { service: "nokmel", status: "ok", sha: deploymentRevision() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
