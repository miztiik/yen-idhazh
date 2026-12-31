/** Which pairs did the judge draw on one night, and how many of the night's candidates does each stand for? */
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { PAIR_LEDGER } from "@idhazh/common-contracts/similarity-judge/history";
import { compareText } from "@idhazh/common-contracts/similarity-judge/preparation";
import { openCouncilLedgerReader, writeAtomically } from "@idhazh/ledger-file-writer";
import { MATRIX_VERSION, MatrixCasesSchema, type MatrixCases } from "./declare-canary-matrix";
import { REPO_ROOT } from "./freeze-similarity-evaluation";
import { pickNewestJudgedRows, type FiledRow } from "./pick-newest-judged-rows";

/** Each pair stands for an equal share of its score band's candidates. */
export function selectDrawnPairs(rows: readonly FiledRow[], date: string): MatrixCases {
  const held = pickNewestJudgedRows(rows).filter(one => one.attempt.date === date).map(one => one.row)
    .sort((a, b) => compareText(a.pair_key, b.pair_key));
  if (held.length === 0) throw new Error(`The pair ledger holds no judged pairs for ${date}`);
  const bands = new Map<string, { available: number; judged: number }>();
  const bandOf = (row: (typeof held)[number]) => `${row.slice_low}:${row.slice_high}`;
  for (const row of held) {
    const band = bands.get(bandOf(row)) ?? { available: row.slice_pairs_available, judged: 0 };
    band.judged += 1;
    bands.set(bandOf(row), band);
  }
  const pairs = held.map(row => {
    const { available, judged } = bands.get(bandOf(row))!;
    return {
      pair_key: row.pair_key, date, left_url_key: row.left_url_key, right_url_key: row.right_url_key,
      cosine: row.cosine, rescaled_score: row.similarity_score,
      draw: { stands_for: available / judged, verdict: row.verdict, verdict_swapped: row.verdict_swapped },
    };
  });
  const scores = pairs.map(pair => pair.rescaled_score);
  const eligible = [...bands.values()].reduce((sum, band) => sum + band.available, 0);
  return MatrixCasesSchema.parse({
    version: MATRIX_VERSION, selection: "drawn", min_score: Math.min(...scores), max_score: Math.max(...scores),
    days: [{ date, trusted: true, eligible }], eligible, pairs,
  });
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { date: { type: "string" }, output: { type: "string" } } });
  if (!values.date || !values.output) throw new Error("Name the night's --date and the --output cases file");
  const ledger = await openCouncilLedgerReader(REPO_ROOT, "config", "state")(PAIR_LEDGER, [values.date]);
  if (!ledger.complete) throw new Error(`The pair ledger could not be read whole for ${values.date}`);
  const cases = selectDrawnPairs(ledger.rows, values.date);
  const target = resolve(values.output);
  await mkdir(dirname(target), { recursive: true });
  await writeAtomically(target, Buffer.from(`${JSON.stringify(cases, null, 2)}\n`));
  console.log(`Drawn ${cases.pairs.length} pairs of ${values.date}, standing for ${cases.eligible} candidates`);
}
