/** What are the TypeScript due check's step-output lines for one checkout, for the Python parity test to compare with the Python script's? */
import { z } from "zod";
import { formatCorpusSquashDueOutputs } from "../src/format-corpus-squash-due-outputs";
import { getCorpusSquashDue } from "../src/get-corpus-squash-due";

// Run by backend/tests/gardener/test_corpus_history_typescript_parity.py, and deleted with it when the Python check is.
const request = z.strictObject({ repo: z.string(), force: z.boolean(), now_ms: z.number() }).parse(JSON.parse(await Bun.stdin.text()));
const answer = await getCorpusSquashDue({ repo: request.repo, force: request.force, now: () => request.now_ms });
process.stdout.write(formatCorpusSquashDueOutputs(answer).map(line => `${line}\n`).join(""));
