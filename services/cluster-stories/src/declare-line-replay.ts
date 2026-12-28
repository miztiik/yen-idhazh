/** What does a fold-line replay read from config and the judge, and what does it write for each day? */
import { Sha256Schema } from "@idhazh/common-contracts";
import { SameEventVerdictSchema } from "@idhazh/common-contracts/schemas/similarity-judge-evaluation";
import { Score, UtcDay } from "@idhazh/common-contracts/story-draw/contract";
import { z } from "zod";

export const LINE_REPLAY_VERSION = "2026-12-28" as const;
export const LINE_REPLAY_FILE = "config/cluster-stories/line-replay.json";
/** `rules` moves the recipe's floor_min to the line; `one_line` asks every pair in a card to clear it on cosine alone. */
export const LINE_REPLAY_ARMS = ["rules", "one_line"] as const;
export type LineReplayArm = (typeof LINE_REPLAY_ARMS)[number];

const Unit = z.number().min(0).max(1);
const rising = (values: readonly (string | number)[]) =>
  values.every((value, index) => index === 0 || values[index - 1]! < value);
const LineValues = z.array(Unit).min(1).refine(rising, "Line values must rise without repeats");
const byArm = <T extends z.ZodType>(value: T) => z.strictObject({ rules: z.array(value), one_line: z.array(value) });

export const LineReplaySettings = z.strictObject({
  version: z.literal(LINE_REPLAY_VERSION),
  changelog: z.array(z.strictObject({ version: UtcDay, change: z.string().min(1) })).min(1).max(5),
  days: z.array(UtcDay).min(1).refine(rising, "Days must be named in order without repeats"),
  line_values: LineValues,
  similarity_tolerance: Unit,
  max_differing_share: Unit,
}).refine(settings => settings.changelog[0]?.version === settings.version).meta({
  version: LINE_REPLAY_VERSION,
  changelog: [{ version: LINE_REPLAY_VERSION, change: "Declare the replayed days, line values and trust bounds.",
    why: "A replay names its inputs instead of listing days from disk." }],
});
export type LineReplaySettings = z.infer<typeof LineReplaySettings>;

const Verdict = SameEventVerdictSchema.nullable();
export const JudgedReading = z.strictObject({ sampling_chance: Unit, verdict: Verdict, verdict_swapped: Verdict });
const pairKeys = { pair_key: Sha256Schema, left_url_key: Sha256Schema, right_url_key: Sha256Schema };

export const JudgedPairsFile = z.strictObject({
  version: z.literal(LINE_REPLAY_VERSION),
  days: z.array(z.strictObject({
    date: UtcDay,
    pairs: z.array(z.strictObject({ ...pairKeys, cosine: Score, judged: JudgedReading })).min(1),
  })),
}).meta({
  version: LINE_REPLAY_VERSION,
  changelog: [{ version: LINE_REPLAY_VERSION, change: "Name one judged pair per day with its stored similarity.",
    why: "The replay reads the judge ledger through one named file." }],
});
export type JudgedPairsFile = z.infer<typeof JudgedPairsFile>;
export type JudgedDay = JudgedPairsFile["days"][number];

export const LineReplayDay = z.strictObject({
  version: z.literal(LINE_REPLAY_VERSION),
  date: UtcDay,
  trusted: z.boolean(),
  line_values: LineValues,
  pairs: z.array(z.strictObject({
    ...pairKeys, cosine: Score, rescaled_score: Score, headline: z.boolean(),
    judged: JudgedReading, together: byArm(z.boolean()),
  })),
  folded_items: byArm(z.int().nonnegative()),
}).refine(day => LINE_REPLAY_ARMS.every(arm => day.folded_items[arm].length === day.line_values.length
  && day.pairs.every(pair => pair.together[arm].length === day.line_values.length)),
"Every arm needs one result per line value").meta({
  version: LINE_REPLAY_VERSION,
  changelog: [{ version: LINE_REPLAY_VERSION, change: "Record each judged pair's scores and what each line folds.",
    why: "The fold line is chosen on the score publishing compares with it." }],
});
export type LineReplayDay = z.infer<typeof LineReplayDay>;
