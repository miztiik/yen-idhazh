/** Prepare one native corpus update using the digest caller's verified private inputs. */
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { CorpusStartupSchema } from "./declare-corpus-contracts";
import { runCorpusTask } from "./run-corpus-task";

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      options: {
        run: { type: "string" }, attempt: { type: "string" }, commit: { type: "string" },
        date: { type: "string" }, trigger: { type: "string" },
        input: { type: "string" }, snapshot: { type: "string" }, scratch: { type: "string" },
      },
    });
    const startup = CorpusStartupSchema.parse({
      group: "corpus", nonce: randomUUID(),
      server: await loadHonoSettings(process.cwd(), "corpus"),
      directory: values.scratch === undefined ? undefined : `${values.scratch}-host`,
      run: {
        run_id: values.run, attempt: Number(values.attempt),
        started_at: new Date().toISOString(), context: createRootContext(),
      },
      harvest: {
        run_id: values.run, attempt: Number(values.attempt), git_sha: values.commit,
        digest_date: values.date, trigger: values.trigger,
        input_root: values.input ?? null, snapshot_root: values.snapshot,
        scratch_root: values.scratch,
      },
    });
    const seal = await runCorpusTask({ root: process.cwd(), startup });
    console.log(JSON.stringify(seal));
    process.exitCode = seal.observation.status === "failed" ? 2 : 0;
  } catch {
    console.error(JSON.stringify({ code: "CORPUS_TASK_FAILED" }));
    process.exitCode = 2;
  }
}
