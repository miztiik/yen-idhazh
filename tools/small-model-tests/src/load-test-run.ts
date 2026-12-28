/** Which settings, prompts, vocabulary and articles does one test run read? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { ArticleSetSchema, TestSettingsSchema } from "./declare-test-contracts";
import type { ArticleSet, TaskName, TestArticle, TestSettings } from "./declare-test-contracts";
import { planTask, TaxonomySchema } from "./plan-task";

const AppSettingsSchema = z.object({
  summarize: z.object({ min_summary_chars: z.int().positive() }).catchall(z.number()),
});
// A workflow_dispatch event carries the operator's form; a missing field was left blank.
const EventSchema = z.object({
  inputs: z.object({ title: z.string().optional(), text: z.string().optional() }).nullish(),
});

export const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));

export async function loadTestSettings(root: string): Promise<TestSettings> {
  return TestSettingsSchema.parse(await readJson(join(root, "config", "small-model-tests.json")));
}

export async function loadTaskPlan(root: string, settings: TestSettings, task: TaskName) {
  const [prompt, taxonomy, app] = await Promise.all([
    readFile(join(root, "config", settings.tasks[task].prompt_file), "utf8"),
    readJson(join(root, "config", "taxonomy.json")),
    readJson(join(root, "config", "idhazh.json")),
  ]);
  return planTask({
    task, settings: settings.tasks[task], prompt: prompt.trim(), taxonomy: TaxonomySchema.parse(taxonomy),
    summarize: AppSettingsSchema.parse(app).summarize,
  });
}

/** How a stance axis and its values read in the report, by id; declining reads as "none". */
export async function readStanceLabels(root: string): Promise<Record<string, string>> {
  const { stance_axes } = TaxonomySchema.parse(await readJson(join(root, "config", "taxonomy.json")));
  return Object.fromEntries(stance_axes.flatMap(axis => [
    [axis.id, axis.display_name ?? axis.id], [axis.decline_id, "none"],
    ...axis.poles.map(pole => [pole.id, pole.display_name ?? pole.id]),
  ]));
}

export async function readArticleSet(path: string): Promise<ArticleSet> {
  return ArticleSetSchema.parse(await readJson(path));
}

/** The operator's own article, cleaned, or null when the dispatch form carried none. */
export async function readTypedArticle(settings: TestSettings, eventPath: string | undefined): Promise<TestArticle | null> {
  const inputs = eventPath === undefined ? undefined : EventSchema.parse(await readJson(eventPath)).inputs;
  const text = sanitizeText(inputs?.text ?? "");
  if (!text) return null;
  const title = sanitizeText(inputs?.title ?? "") || "Operator article";
  const length = title.length + text.length;
  // Refuse rather than cut: a summary of half an article would look like a summary of all of it.
  if (length > settings.input_max_chars) {
    throw new Error(`The typed article has ${length} characters; the limit is ${settings.input_max_chars}.`);
  }
  return {
    id: "operator-article", source: "operator", title, text,
    url: null, publisher: null, published_at: null, length_line: null, reference: null,
  };
}
