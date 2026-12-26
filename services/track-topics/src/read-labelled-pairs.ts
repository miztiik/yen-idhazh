/** Which labelled report pairs does the event-linking replay score, grouped into connected sets? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { StorySchema, type Story } from "./declare-topic-contracts";

const DAY_MS = 86_400_000;

const ReportSchema = z.object({
  day: z.iso.date(), outlet: z.string().min(1), title: z.string().min(1), summary: z.string().min(1), url: z.string().min(1),
});
const PairsFileSchema = z.object({ rows: z.array(z.object({ id: z.string().min(1), a: ReportSchema, b: ReportSchema })) });
const VerdictSchema = z.object({ pair_id: z.string().min(1), verdict: z.enum(["same", "different", "cannot_tell"]) });

export type LabelledPair = { a: string; b: string; same: boolean; days_apart: number };
export type LabelledPairs = { sets: Story[][]; pairs: LabelledPair[] };

const storyId = (url: string) => `labelled-${createHash("sha256").update(url).digest("hex").slice(0, 32)}`;

function toStory(report: z.infer<typeof ReportSchema>): Story {
  return StorySchema.parse({
    story_id: storyId(report.url), date: report.day, published_at: null, source_id: report.outlet,
    source_name: report.outlet, title: report.title.slice(0, 500), summary: report.summary.slice(0, 20_000),
    url: report.url.slice(0, 4096), same_story_as: null, ran_earlier: [],
  });
}

/** A repeated pair counts once, and a pair judged both ways or "cannot tell" is left out. */
export function parseLabelledPairs(pairsJson: string, verdictLines: string): LabelledPairs {
  const verdicts = new Map(verdictLines.split(/\r?\n/u).filter(line => line.trim() !== "")
    .map(line => VerdictSchema.parse(JSON.parse(line))).map(entry => [entry.pair_id, entry.verdict]));
  const stories = new Map<string, Story>();
  const judged = new Map<string, { a: string; b: string; verdicts: Set<string>; days_apart: number }>();
  for (const row of PairsFileSchema.parse(JSON.parse(pairsJson)).rows) {
    const verdict = verdicts.get(row.id);
    if (verdict === undefined || verdict === "cannot_tell") continue;
    const [first, second] = [toStory(row.a), toStory(row.b)];
    if (first.story_id === second.story_id) continue;
    for (const story of [first, second]) if (!stories.has(story.story_id)) stories.set(story.story_id, story);
    const key = [first.story_id, second.story_id].sort().join("|");
    const held = judged.get(key) ?? {
      a: first.story_id, b: second.story_id, verdicts: new Set<string>(),
      days_apart: Math.abs(Date.parse(row.a.day) - Date.parse(row.b.day)) / DAY_MS,
    };
    held.verdicts.add(verdict);
    judged.set(key, held);
  }
  const pairs = [...judged.values()].filter(pair => pair.verdicts.size === 1)
    .map(({ a, b, verdicts: held, days_apart }) => ({ a, b, same: held.has("same"), days_apart }));
  return { sets: connectedSets(pairs).map(set => set.map(id => stories.get(id)!)), pairs };
}

/** Stories linked by any judged pair, so no replayed set leaves a labelled relation out. */
export function connectedSets(pairs: readonly Pick<LabelledPair, "a" | "b">[]): string[][] {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    const next = parent.get(id) ?? id;
    if (next === id) return id;
    const root = find(next);
    parent.set(id, root);
    return root;
  };
  for (const { a, b } of pairs) {
    for (const id of [a, b]) if (!parent.has(id)) parent.set(id, id);
    parent.set(find(a), find(b));
  }
  const sets = new Map<string, string[]>();
  for (const id of parent.keys()) {
    const root = find(id);
    sets.set(root, [...(sets.get(root) ?? []), id]);
  }
  return [...sets.values()];
}

export async function readLabelledPairs(
  root: string, files: { pairs_file: string; verdicts_file: string },
): Promise<LabelledPairs> {
  const [pairs, verdicts] = await Promise.all([files.pairs_file, files.verdicts_file]
    .map(file => readFile(join(root, file), "utf8")));
  return parseLabelledPairs(pairs!, verdicts!);
}
