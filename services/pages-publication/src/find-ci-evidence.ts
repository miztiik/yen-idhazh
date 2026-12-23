/** Which default-branch commit did a full CI run verify, and which commit was last deployed? */
import type { PublicationEvidence } from "./declare-publication-contracts";

export type CiRun = Readonly<{
  id: number; run_number: number; head_sha: string; status: string; conclusion: string | null; event: string;
}>;
export type Deployment = Readonly<{ id: number; sha: string; ref: string }>;
export type CiTrigger = "push" | "workflow_dispatch";

export interface PublicationEvidenceSource {
  /** Newest first, at most `limit` CI runs on `branch` for one trigger. */
  listCiRuns(query: Readonly<{ branch: string; event: CiTrigger; successfulOnly: boolean; limit: number }>): Promise<readonly CiRun[]>;
  /** The conclusion of the run's one code gate job; "missing" when it has none or several. */
  readGateConclusion(runId: number): Promise<string>;
  listDeployments(): Promise<readonly Deployment[]>;
  hasSucceeded(deploymentId: number): Promise<boolean>;
}

// The Actions and deployments APIs return at most 100 records per page.
export const GITHUB_PAGE_SIZE = 100;

/** The newest full CI result, never stepping past a pending or failed push. Gates are read only as far as needed. */
export async function selectCiAnchor(
  runs: readonly CiRun[], readGate: (runId: number) => Promise<string>,
): Promise<Pick<PublicationEvidence, "conclusion" | "checked">> {
  for (const run of runs) {
    if (run.status !== "completed" || run.conclusion !== "success") {
      if (run.event === "push") return { conclusion: "blocked", checked: null };
      continue;
    }
    const gate = await readGate(run.id);
    if (gate === "skipped") continue;
    if (gate !== "success") return { conclusion: "blocked", checked: null };
    return { conclusion: "success", checked: run.head_sha };
  }
  return { conclusion: "not_verified", checked: null };
}

async function findDeployedCommit(source: PublicationEvidenceSource, branch: string): Promise<string | null> {
  for (const deployment of await source.listDeployments()) {
    if (deployment.ref !== branch) continue;
    if (await source.hasSucceeded(deployment.id)) return deployment.sha;
  }
  return null;
}

export async function findPublicationEvidence(
  source: PublicationEvidenceSource, branch: string,
): Promise<PublicationEvidence> {
  const pushes = await source.listCiRuns({ branch, event: "push", successfulOnly: false, limit: GITHUB_PAGE_SIZE });
  const manual = await source.listCiRuns({ branch, event: "workflow_dispatch", successfulOnly: true, limit: 1 });
  const runs = [...pushes, ...manual].sort((left, right) => right.run_number - left.run_number);
  const anchor = await selectCiAnchor(runs, runId => source.readGateConclusion(runId));
  return { ...anchor, deployed: await findDeployedCommit(source, branch) };
}
