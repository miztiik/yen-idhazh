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
type Verdict = z.infer<typeof VerdictSchema>["verdict"];

/** Whether two reports belong to one event, and whether they tell one occurrence; null where the labels cannot say. */
export type LabelledPair = {
  a: string; b: string; same_event: boolean | null; same_occurrence: boolean | null; days_apart: number;
};
export type LabelledPairs = { sets: Story[][]; pairs: LabelledPair[] };
export type LabelledPairFiles = { pairs_file: string; occurrence_verdicts_file: string; event_verdicts_file: string };

const storyId = (url: string) => `labelled-${createHash("sha256").update(url).digest("hex").slice(0, 32)}`;

function toStory(report: z.infer<typeof ReportSchema>): Story {
  return StorySchema.parse({
    story_id: storyId(report.url), date: report.day, published_at: null, source_id: report.outlet,
    source_name: report.outlet, title: report.title.slice(0, 500), summary: report.summary.slice(0, 20_000),
    url: report.url.slice(0, 4096), same_story_as: null, ran_earlier: [],
  });
}

const readVerdicts = (lines: string) => new Map(lines.split(/\r?\n/u).filter(line => line.trim() !== "")
  .map(line => VerdictSchema.parse(JSON.parse(line))).map(entry => [entry.pair_id, entry.verdict]));

/** "Cannot tell" says nothing, and a pair judged both ways says neither. */
const settle = (verdicts: ReadonlySet<Verdict>) =>
  verdicts.has("same") === verdicts.has("different") ? null : verdicts.has("same");

/**
 * A repeated pair counts once, and a pair neither label settles is left out. One occurrence is always one event, so
 * the event verdicts only cover the pairs not labelled one occurrence.
 */
export function parseLabelledPairs(pairsJson: string, occurrenceLines: string, eventLines: string): LabelledPairs {
  const occurrences = readVerdicts(occurrenceLines);
  const events = readVerdicts(eventLines);
  const stories = new Map<string, Story>();
  const judged = new Map<string, {
    a: string; b: string; occurrence: Set<Verdict>; event: Set<Verdict>; days_apart: number;
  }>();
  for (const row of PairsFileSchema.parse(JSON.parse(pairsJson)).rows) {
    const [first, second] = [toStory(row.a), toStory(row.b)];
    if (first.story_id === second.story_id) continue;
    for (const story of [first, second]) if (!stories.has(story.story_id)) stories.set(story.story_id, story);
    const key = [first.story_id, second.story_id].sort().join("|");
    const held = judged.get(key) ?? {
      a: first.story_id, b: second.story_id, occurrence: new Set<Verdict>(), event: new Set<Verdict>(),
      days_apart: Math.abs(Date.parse(row.a.day) - Date.parse(row.b.day)) / DAY_MS,
    };
    const occurrence = occurrences.get(row.id) ?? "cannot_tell";
    held.occurrence.add(occurrence);
    held.event.add(occurrence === "same" ? "same" : events.get(row.id) ?? "cannot_tell");
    judged.set(key, held);
  }
  const pairs = [...judged.values()].map(({ a, b, occurrence, event, days_apart }) =>
    ({ a, b, same_event: settle(event), same_occurrence: settle(occurrence), days_apart }))
    .filter(pair => pair.same_event !== null || pair.same_occurrence !== null);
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

export async function readLabelledPairs(root: string, files: LabelledPairFiles): Promise<LabelledPairs> {
  const [pairs, occurrences, events] = await Promise.all(
    [files.pairs_file, files.occurrence_verdicts_file, files.event_verdicts_file]
      .map(file => readFile(join(root, file), "utf8")));
  return parseLabelledPairs(pairs!, occurrences!, events!);
}
