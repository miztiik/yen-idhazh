/** Print what the TypeScript reader decides for each named bundle and runner, as one JSON document, for the Python parity test. */
import { nameControlOpening, nameControlTask } from "../src/name-control-evidence";
import type { ControlJob, ControlOperation } from "../src/name-control-evidence";
import { ControlEvidenceRefusal, loadControlRegistry, readControlReceipt } from "../src/read-control-evidence";
import type { ControlRegistry, VerifiedControlFile } from "../src/read-control-evidence";
import { COMMITTED_CONFIG } from "./build-gardener-service";

type Case = { name: string; bundle: string; job: ControlJob; operation: ControlOperation; run_id: string; attempt: number; revision: string };
type Verdict =
  | { kind: "absent" | "unread" }
  | { kind: "refused"; id: string }
  | { kind: "admitted"; path: string; sha256: string; unit_id: string; host_unit_id: string | null };

const admitted = (found: VerifiedControlFile): Verdict => ({
  kind: "admitted", path: found.path, sha256: found.sha256, unit_id: found.envelope.unit_id,
  host_unit_id: "host_unit_id" in found.row ? found.row.host_unit_id : null,
});

async function decide(read: () => Promise<VerifiedControlFile | undefined>): Promise<{ verdict: Verdict; found: VerifiedControlFile | undefined }> {
  try {
    const found = await read();
    return { verdict: found === undefined ? { kind: "absent" } : admitted(found), found };
  } catch (error) {
    // Only a refusal is a verdict; any other error is a defect in the reader and must fail the run.
    if (!(error instanceof ControlEvidenceRefusal)) throw error;
    return { verdict: { kind: "refused", id: error.id }, found: undefined };
  }
}

// The opening is read first and its unit is what the task must link to, as the Python verifier checks them. A refused
// opening ends the read, so the task is not read.
async function decideCase(registry: ControlRegistry, { bundle, job, operation, run_id, attempt, revision }: Case) {
  const opening = nameControlOpening(job, { run_id, attempt, revision });
  const task = nameControlTask(opening, operation);
  const first = await decide(() => readControlReceipt({ root: bundle, file: opening, registry }));
  if (first.verdict.kind === "refused") return { opening: first.verdict, task: { kind: "unread" } satisfies Verdict };
  const second = await decide(() => readControlReceipt({ root: bundle, file: task, registry, hostUnit: first.found?.envelope.unit_id ?? null }));
  return { opening: first.verdict, task: second.verdict };
}

const cases = JSON.parse(await Bun.stdin.text()) as Case[];
const registry = await loadControlRegistry(COMMITTED_CONFIG);
const rows: Record<string, unknown> = {};
for (const item of cases) rows[item.name] = await decideCase(registry, item);
console.log(JSON.stringify(rows));
