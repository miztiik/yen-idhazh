/** Name one private operator input and bind its publication to the current checkout. */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { CommitShaSchema, createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { CORPUS_JOB, CorpusStartupSchema } from "./declare-corpus-contracts";
import { loadCorpusSettings } from "./load-corpus-settings";

export async function createImportStartup(root: string, path: string, publish: boolean) {
  const server = await loadHonoSettings(root, "corpus");
  const settings = await loadCorpusSettings();
  const { stdout } = await promisify(execFile)("git", ["rev-parse", "--verify", "HEAD"], {
    cwd: root, timeout: server.supervision.readiness_timeout_ms, windowsHide: true,
  });
  const git_sha = CommitShaSchema.parse(stdout.trim());
  const started_at = new Date().toISOString();
  const digest_date = started_at.slice(0, 10);
  const run_id = `${digest_date}-${Date.parse(started_at)}`;
  const workspace = `backend/var/${CORPUS_JOB}/${randomUUID()}`;
  return CorpusStartupSchema.parse({
    group: "corpus", nonce: randomUUID(), server, directory: `${workspace}/host`,
    run: { run_id, attempt: 1, started_at, context: createRootContext() },
    harvest: {
      run_id, attempt: 1, git_sha, digest_date, trigger: "manual", input_root: null,
      snapshot_root: publish ? `${workspace}/baseline` : settings.dataset_root, scratch_root: `${workspace}/prepared`,
    },
    import_file: path,
    ...(publish ? { publication: { lease: randomUUID() } } : {}),
  });
}
