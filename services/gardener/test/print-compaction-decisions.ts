/** What does the TypeScript build answer for every case of the compaction decisions grid the Python test sends it, as one JSON object? */
import { GridSchema, answerCompactionDecisions } from "./answer-compaction-decisions";

// Run by backend/tests/gardener/tasks/test_compaction_decisions_typescript_parity.py, and deleted with it when the Python compaction is.
process.stdout.write(JSON.stringify(answerCompactionDecisions(GridSchema.parse(JSON.parse(await Bun.stdin.text())))));
