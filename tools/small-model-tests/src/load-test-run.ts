/** Which settings, prompts, vocabulary and articles does one test run read? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { TestSettingsSchema } from "./declare-test-contracts";
import type { TaskName, TestSettings } from "./declare-test-contracts";
import { planTask, TaxonomySchema } from "./plan-task";

export type Article = { id: string; source: "example" | "operator"; title: string; text: string };

const AppSettingsSchema = z.object({ summarize: z.object({ min_summary_chars: z.int().positive() }) });
// A workflow_dispatch event carries the operator's form; a missing field was left blank.
const EventSchema = z.object({
  inputs: z.object({ title: z.string().optional(), text: z.string().optional() }).nullish(),
});

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, "utf8"));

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
    minSummaryChars: AppSettingsSchema.parse(app).summarize.min_summary_chars,
  });
}

/** The committed examples, then the operator's own article when the dispatch form carried one. */
export async function readTestArticles(settings: TestSettings, eventPath: string | undefined): Promise<Article[]> {
  const articles: Article[] = settings.examples.map(example => ({ ...example, source: "example" }));
  const inputs = eventPath === undefined ? undefined : EventSchema.parse(await readJson(eventPath)).inputs;
  const text = sanitizeText(inputs?.text ?? "");
  if (text) {
    const title = sanitizeText(inputs?.title ?? "") || "Operator article";
    articles.push({ id: "operator-article", source: "operator", title, text });
  }
  for (const article of articles) {
    const length = article.title.length + article.text.length;
    // Refuse rather than cut: a summary of half an article would look like a summary of all of it.
    if (length > settings.input_max_chars) {
      throw new Error(`Article ${article.id} has ${length} characters; the limit is ${settings.input_max_chars}.`);
    }
  }
  return articles;
}
