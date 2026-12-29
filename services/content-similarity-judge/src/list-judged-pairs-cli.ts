/** Which pairs did the judge read on the replay days? Write them to one named file for the replay. */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { compareInvocations, PAIR_LEDGER } from "@idhazh/common-contracts/similarity-judge/history";
import { SimilarityPairRowSchema, type SimilarityPairRow } from "@idhazh/common-contracts/similarity-judge/pair-row";
import { compareText, type DrawAttempt } from "@idhazh/common-contracts/similarity-judge/preparation";
import { openCouncilLedgerReader } from "@idhazh/ledger-file-writer";
import {
  JudgedPairsFile, LINE_REPLAY_FILE, LINE_REPLAY_VERSION, LineReplaySettings,
} from "../../cluster-stories/src/declare-line-replay";

type FiledRow = DrawAttempt & { row: Record<string, unknown> };

/** One row per pair and day, from the newest run that filed it; a row with no sampling chance was never judged. */
export function selectJudgedPairs(rows: readonly FiledRow[], days: readonly string[]): JudgedPairsFile["days"] {
  const newest = new Map<string, { attempt: DrawAttempt; row: SimilarityPairRow }>();
  for (const { date, run_id, attempt, row: cells } of rows) {
    const row = SimilarityPairRowSchema.parse(cells);
    if (row.sampling_chance === null) continue;
    const key = `${date}/${row.pair_key}`, filed = { date, run_id, attempt };
    const held = newest.get(key);
    if (held === undefined || compareInvocations(held.attempt, filed) < 0) newest.set(key, { attempt: filed, row });
  }
  return days.map(date => {
    const pairs = [...newest.values()].filter(held => held.attempt.date === date).map(({ row }) => ({
      pair_key: row.pair_key, left_url_key: row.left_url_key, right_url_key: row.right_url_key, cosine: row.cosine,
      judged: { sampling_chance: row.sampling_chance!, verdict: row.verdict, verdict_swapped: row.verdict_swapped },
    })).sort((a, b) => compareText(a.pair_key, b.pair_key));
    if (pairs.length === 0) throw new Error(`The pair ledger holds no judged pairs for ${date}`);
    return { date, pairs };
  });
}

async function main() {
  const { values } = parseArgs({ strict: true, options: {
    root: { type: "string" }, config: { type: "string" }, state: { type: "string" }, out: { type: "string" },
  } });
  if (!values.out) throw new Error("--out is required");
  const root = resolve(values.root ?? process.cwd());
  const settings = LineReplaySettings.parse(
    JSON.parse(await readFile(resolve(root, values.config ?? LINE_REPLAY_FILE), "utf8")));
  const ledger = await openCouncilLedgerReader(root, "config", values.state ?? "state")(PAIR_LEDGER, settings.days);
  if (!ledger.complete) throw new Error("The pair ledger could not be read whole for every replay day");
  const file = JudgedPairsFile.parse(
    { version: LINE_REPLAY_VERSION, days: selectJudgedPairs(ledger.rows, settings.days) });
  const target = resolve(root, values.out);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(`${target}.tmp`, JSON.stringify(file));
  await rename(`${target}.tmp`, target);
  writeEventLine({ event: "line-replay-judged-pairs", rows: ledger.rows.length,
    days: file.days.map(day => ({ date: day.date, pairs: day.pairs.length })) });
}

if (import.meta.main) {
  try { await main(); }
  catch (error) {
    writeLogLine(`Judged pairs were not listed: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exitCode = 1;
  }
}
