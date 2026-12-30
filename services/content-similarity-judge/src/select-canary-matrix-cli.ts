/** Which near-line pairs from the named replay days does the judge comparison ask about? */
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { writeAtomically } from "@idhazh/ledger-file-writer";
// The replay owns its day file; only this local pick reads it, so the hosted jobs need not install the replay.
import { LineReplayDay } from "../../cluster-stories/src/declare-line-replay";
import {
  MATRIX_VERSION, MatrixCasesSchema, type MatrixCases, type MatrixSettings, type NearLinePairKeys,
} from "./declare-canary-matrix";
import { DEFAULT_CONFIG_DIR } from "./freeze-similarity-evaluation";
import { readMatrixSettings } from "./read-canary-matrix";
import { shaText } from "./similarity-digests";

/** Each wanted pair once, from its earliest trusted day, beside how many wanted pairs each day holds. */
export function collectReplayPairs(
  days: readonly LineReplayDay[], wanted: (pair: LineReplayDay["pairs"][number]) => boolean,
) {
  const byDate = [...days].sort((a, b) => a.date.localeCompare(b.date));
  if (new Set(byDate.map(day => day.date)).size !== byDate.length) throw new Error("Name each replay day once");
  const found = new Map<string, NearLinePairKeys>();
  const counted = byDate.map(day => {
    let eligible = 0;
    for (const pair of day.trusted ? day.pairs : []) {
      if (!wanted(pair)) continue;
      eligible++;
      const { pair_key, left_url_key, right_url_key, cosine, rescaled_score } = pair;
      if (!found.has(pair_key)) {
        found.set(pair_key, { pair_key, date: day.date, left_url_key, right_url_key, cosine, rescaled_score });
      }
    }
    return { date: day.date, trusted: day.trusted, eligible };
  });
  return { found, days: counted };
}

/**
 * Untrusted days are skipped, a pair judged on two days counts once from its earliest, and the pick is the pairs
 * whose key hashes lowest, so a rerun over the same files picks the same pairs.
 */
export function selectNearLinePairs(days: readonly LineReplayDay[], nearLine: MatrixSettings["near_line"]): MatrixCases {
  const { min_score, max_score, pairs: limit } = nearLine;
  const { found: eligible, days: counted } = collectReplayPairs(days,
    pair => pair.rescaled_score >= min_score && pair.rescaled_score <= max_score);
  if (eligible.size === 0) throw new Error("The named replay days hold no trusted pair in the near-line range");
  const picked = [...eligible.values()]
    .map(pair => ({ pair, rank: shaText(pair.pair_key) }))
    .sort((a, b) => a.rank < b.rank ? -1 : 1)
    .slice(0, limit).map(entry => entry.pair);
  return MatrixCasesSchema.parse({
    version: MATRIX_VERSION, min_score, max_score, days: counted, eligible: eligible.size, pairs: picked,
  });
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { day: { type: "string", multiple: true }, output: { type: "string" } } });
  if (!values.day?.length || !values.output) throw new Error("Name each --day replay file and the --output cases file");
  const [settings, ...days] = await Promise.all([
    readMatrixSettings(DEFAULT_CONFIG_DIR),
    ...values.day.map(async path => LineReplayDay.parse(await Bun.file(path).json())),
  ]);
  const cases = selectNearLinePairs(days, settings.near_line);
  await mkdir(dirname(values.output), { recursive: true });
  await writeAtomically(values.output, Buffer.from(`${JSON.stringify(cases, null, 2)}\n`));
  console.log(`Picked ${cases.pairs.length} of ${cases.eligible} near-line pairs; skipped untrusted days: `
    + (cases.days.filter(day => !day.trusted).map(day => day.date).join(", ") || "none"));
}
