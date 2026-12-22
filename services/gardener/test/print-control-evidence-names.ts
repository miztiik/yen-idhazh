/** Print the control-evidence names the TypeScript runners give each case, as one JSON document, for the Python parity test. */
import {
  CONTROL_JOBS, CONTROL_OPERATIONS, CONTROL_OPERATIONS_OF, CONTROL_PIPELINE, CONTROL_TASK_PRODUCER, nameControlArtifact,
  nameControlOpening, nameControlTask, nameRawScope,
} from "../src/name-control-evidence";
import type { ControlJob, ExpectedControlFile } from "../src/name-control-evidence";

type Case = { job: ControlJob; run_id: string; attempt: number; revision: string };

const describeFile = ({ writer, date, ledger, receipt }: ExpectedControlFile) => ({ writer, date, ledger, receipt });

// A refusal is a validation error from the contracts; anything else is a defect in the names and must fail the run.
const isRefusal = (error: unknown) => error instanceof Error && error.name === "ZodError";

function nameCase({ job, run_id, attempt, revision }: Case) {
  try {
    const opening = nameControlOpening(job, { run_id, attempt, revision });
    return {
      opening: describeFile(opening),
      tasks: Object.fromEntries(CONTROL_OPERATIONS_OF[job].map(operation => [operation, describeFile(nameControlTask(opening, operation))])),
      artifact: nameControlArtifact(job, run_id, attempt),
      scopes: { host: nameRawScope("host-fingerprint", opening.date), task: nameRawScope("task-performance", opening.date) },
    };
  } catch (error) {
    if (!isRefusal(error)) throw error;
    return null;
  }
}

const cases = JSON.parse(await Bun.stdin.text()) as Case[];
console.log(JSON.stringify({
  constants: {
    jobs: CONTROL_JOBS, operations: CONTROL_OPERATIONS, operations_of: CONTROL_OPERATIONS_OF,
    pipeline: CONTROL_PIPELINE, task_producer: CONTROL_TASK_PRODUCER,
  },
  rows: cases.map(nameCase),
}));
