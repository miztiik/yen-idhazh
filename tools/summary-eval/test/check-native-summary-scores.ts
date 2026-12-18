/** Verify the production saved-score caller prepares and uses both real owned scorers. */
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadWorkflowSettings } from "../src/contracts/workflow-settings.schema";
import { runScoreSavedEvaluation } from "../src/score-saved-summaries";

const root = process.cwd();
const workflowSettings = loadWorkflowSettings(root);
const scratch = mkdtempSync(join(tmpdir(), "native-summary-scores-"));
try {
  const trace = join(scratch, "startup.jsonl");
  copyFileSync(fileURLToPath(new URL("./unieval-startup-trace.py", import.meta.url)), join(scratch, "sitecustomize.py"));
  process.env.PYTHONPATH = [scratch, process.env.PYTHONPATH].filter(Boolean).join(delimiter);
  process.env.IDHAZH_UNIEVAL_DIAGNOSTICS = trace;
  const requestsPath = join(scratch, "requests.jsonl");
  writeFileSync(requestsPath, `${JSON.stringify({
    source_text: "The town library opened a reading room with twelve desks.",
    summary_text: "The library opened a twelve-desk reading room.",
    hhem_full: false,
    request_id: randomUUID(),
    correlation_id: randomUUID(),
  })}\n`);
  const result = await runScoreSavedEvaluation({ root, requestsPath, workflowSettings });
  console.log(JSON.stringify(result));
  if (!result.ok) {
    const file = Bun.file(trace);
    if (await file.exists() && file.size <= workflowSettings.control_max_bytes) {
      console.error((await file.text()).trim());
    }
    process.exitCode = 1;
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
