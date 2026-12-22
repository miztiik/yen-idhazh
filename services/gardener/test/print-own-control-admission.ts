/** Print what the TypeScript admission decides for each bundle of the appending job's own evidence, as one JSON document, for the Python parity test. */
import { admitOwnControlEvidence } from "../src/admit-control-evidence";
import { ControlAdmissionRefusal } from "../src/declare-control-admission-refusal";
import { loadControlRegistry } from "../src/read-control-evidence";
import { COMMITTED_CONFIG } from "./build-gardener-service";

type Case = { name: string; bundle: string; run_id: string; attempt: number; revision: string };
type Verdict = { kind: "admitted"; files: string[] } | { kind: "refused"; id: string; job: string | null };

async function decide(registry: Awaited<ReturnType<typeof loadControlRegistry>>, input: Case): Promise<Verdict> {
  try {
    const files = await admitOwnControlEvidence({
      bundle: input.bundle, run: { run_id: input.run_id, attempt: input.attempt, revision: input.revision }, registry, held: [],
    });
    return { kind: "admitted", files: files.map(file => file.path) };
  } catch (error) {
    // Only a refusal is a verdict; any other error is a defect in the admission and must fail the run.
    if (!(error instanceof ControlAdmissionRefusal)) throw error;
    return { kind: "refused", id: error.id, job: error.job };
  }
}

const cases = JSON.parse(await Bun.stdin.text()) as Case[];
const registry = await loadControlRegistry(COMMITTED_CONFIG);
const rows: Record<string, Verdict> = {};
for (const input of cases) rows[input.name] = await decide(registry, input);
console.log(JSON.stringify(rows));
