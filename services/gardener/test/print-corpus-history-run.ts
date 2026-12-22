/** What does the TypeScript corpus history rewrite do to one repository, for the Python parity test to compare with the Python program's? */
import { HistoryPolicySchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { recordCorpusCheckpoint } from "../src/record-corpus-checkpoint";
import { rewriteCorpusHistory } from "../src/rewrite-corpus-history";
import type { CorpusHistoryProgress } from "../src/rewrite-corpus-history";

// Run by backend/tests/gardener/test_corpus_history_typescript_parity.py, and deleted with it when the Python rewrite is.
const RequestSchema = z.strictObject({
  repo: z.string(),
  policy: z.record(z.string(), z.unknown()),
  today: z.string(),
  now_ms: z.number(),
  git_environment: z.record(z.string(), z.string()),
});

const request = RequestSchema.parse(JSON.parse(await Bun.stdin.text()));
const events: CorpusHistoryProgress[] = [];
const result = await rewriteCorpusHistory({
  repo: request.repo,
  policy: HistoryPolicySchema.parse(request.policy),
  today: request.today,
  recordRun: recordCorpusCheckpoint,
  now: () => request.now_ms,
  report: event => void events.push(event),
  gitEnvironment: request.git_environment,
  // Git's words are the step log's, and this program's output is the one JSON line the parity test reads.
  writeGitDiagnostic: () => undefined,
});
process.stdout.write(JSON.stringify({ result, events }));
