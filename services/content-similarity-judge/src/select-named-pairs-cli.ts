/** Which replayed pairs does a file of pair keys name for the judge comparison? */
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { writeAtomically } from "@idhazh/ledger-file-writer";
// The replay owns its day file; only this local pick reads it, so the hosted jobs need not install the replay.
import { LineReplayDay } from "../../cluster-stories/src/declare-line-replay";
import { MATRIX_VERSION, MatrixCasesSchema, type MatrixCases } from "./declare-canary-matrix";
import { RulingsSchema } from "./declare-canary-report";
import { collectReplayPairs } from "./select-canary-matrix-cli";

/** The named pairs in the given order; a key no trusted day holds is refused rather than dropped. */
export function selectNamedPairs(days: readonly LineReplayDay[], keys: readonly string[]): MatrixCases {
  const wanted = new Set(keys);
  const { found, days: counted } = collectReplayPairs(days, pair => wanted.has(pair.pair_key));
  const missing = keys.filter(key => !found.has(key));
  if (missing.length) throw new Error(`No trusted replay day holds these pairs: ${missing.join(", ")}`);
  const pairs = keys.map(key => found.get(key)!);
  const scores = pairs.map(pair => pair.rescaled_score);
  return MatrixCasesSchema.parse({
    version: MATRIX_VERSION, selection: "named", min_score: Math.min(...scores), max_score: Math.max(...scores),
    days: counted, eligible: pairs.length, pairs,
  });
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    pairs: { type: "string" }, day: { type: "string", multiple: true }, output: { type: "string" },
  } });
  if (!values.pairs || !values.day?.length || !values.output) {
    throw new Error("Name the --pairs keys file, each --day replay file and the --output cases file");
  }
  const [{ rulings }, ...days] = await Promise.all([
    Bun.file(values.pairs).json().then(raw => RulingsSchema.parse(raw)),
    ...values.day.map(async path => LineReplayDay.parse(await Bun.file(path).json())),
  ]);
  const cases = selectNamedPairs(days, rulings.map(one => one.pair_key));
  await mkdir(dirname(values.output), { recursive: true });
  await writeAtomically(values.output, Buffer.from(`${JSON.stringify(cases, null, 2)}\n`));
  console.log(`Named ${cases.pairs.length} pairs from ${cases.days.filter(day => day.eligible > 0).length} days`);
}
