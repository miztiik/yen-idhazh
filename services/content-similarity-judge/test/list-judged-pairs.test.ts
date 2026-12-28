/** Does the listing keep the newest run's row for each pair, and leave out pairs no run sampled? */
import { expect, test } from "bun:test";
import { SimilarityPairRowSchema } from "@idhazh/common-contracts/similarity-judge/pair-row";
import { selectJudgedPairs } from "../src/list-judged-pairs-cli";

const row = SimilarityPairRowSchema.parse(await Bun.file(new URL(
  "../../../tests/fixtures/contracts/story-similarity-pair-verdict/a-judged-pair-with-its-slice-and-chance.json",
  import.meta.url)).json());

test("a pair drawn by two runs keeps the newer run's chance, and an unsampled pair is left out", () => {
  const filed = (run_id: string, changes: object) => ({ date: row.date, run_id, attempt: 1, row: { ...row, ...changes } });
  const newer = { slice_pairs_usable: 3, sampling_chance: 3 / row.slice_pairs_available };
  const days = selectJudgedPairs([
    filed(`${row.date}-900`, { slice_pairs_usable: 2, sampling_chance: 2 / row.slice_pairs_available }),
    filed(`${row.date}-1000`, newer),
    filed(`${row.date}-800`, { slice_pairs_usable: 1, sampling_chance: 1 / row.slice_pairs_available }),
    filed(`${row.date}-1001`, { slice_pairs_usable: null, sampling_chance: null }),
  ], [row.date]);

  expect(days[0]!.pairs.map(pair => [pair.pair_key, pair.judged.sampling_chance]))
    .toEqual([[row.pair_key, newer.sampling_chance]]);
});
