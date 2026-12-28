/** Which articles does one test run use, and what did production answer for them? */
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DigestSelectedArticlesArtifactSchema } from "@idhazh/common-contracts";
import type { DigestSelectedArticlesArtifact } from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import { UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { ArticleSetSchema, TEST_VERSION } from "./declare-test-contracts";
import type { ArticleSet, ReferenceAnswer, TestArticle, TestSettings } from "./declare-test-contracts";
import { loadTestSettings, readJson, readTypedArticle } from "./load-test-run";
import { readWorkerMachine } from "./read-worker-machine";
import { escapeText } from "./render-summary";

type Selected = DigestSelectedArticlesArtifact["articles"][number];
type ProductionAnswer = { reference: ReferenceAnswer; length_line: string };

// The production digest's workflow; its runs and artifact names are what this test reads.
const DIGEST_WORKFLOW = "digest.yml";
const CaptureSchema = z.object({ prompt: z.string().min(1) });
const LengthPromptSchema = z.object({ prompt_files: z.object({ request_summary_length: z.string().min(1) }) });
const RunIdSchema = z.string().regex(/^[0-9]+$/u);

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Closest to the median text length first; ties go to the lower item id, so a run can be repeated. */
export function orderByMedianLength<T extends { article_text: string; item_id: string }>(articles: readonly T[]): T[] {
  const lengths = articles.map(article => article.article_text.length).sort((a, b) => a - b);
  const middle = Math.floor(lengths.length / 2);
  const median = lengths.length % 2 ? lengths[middle]! : (lengths[middle - 1]! + lengths[middle]!) / 2;
  const distance = (article: T) => Math.abs(article.article_text.length - median);
  return [...articles].sort((a, b) => distance(a) - distance(b) || a.item_id.localeCompare(b.item_id));
}

/** The median-length articles production answered, one per publisher, within the test's input limit. */
export async function chooseArticles(
  articles: readonly Selected[], settings: Pick<TestSettings, "digest_articles" | "input_max_chars">,
  readAnswer: (article: Selected) => Promise<ProductionAnswer | null>,
): Promise<{ article: Selected; answer: ProductionAnswer }[]> {
  const chosen: { article: Selected; answer: ProductionAnswer }[] = [];
  const publishers = new Set<string>();
  for (const article of orderByMedianLength(articles)) {
    if (chosen.length === settings.digest_articles) break;
    const publisher = article.publisher_id ?? article.feed_id;
    if (publishers.has(publisher) || article.title.length + article.article_text.length > settings.input_max_chars) continue;
    const answer = await readAnswer(article);
    if (answer === null) continue;
    publishers.add(publisher);
    chosen.push({ article, answer });
  }
  return chosen;
}

/** The production length instruction inside a captured request, found by the committed template's wording. */
export function readLengthLine(prompt: string, template: string): string {
  const pattern = template.trim().split(/\$[a-z_]+/u).map(escapeRegex).join("\\d+");
  const line = new RegExp(pattern, "u").exec(prompt)?.[0];
  if (line === undefined) throw new Error("The captured request has no length line in the committed wording.");
  return line;
}

/** The captured request without the article, which the report shows on its own. */
export function withoutArticleText(prompt: string): string {
  const article = new RegExp(`${escapeRegex(UNTRUSTED_OPEN)}[\\s\\S]*${escapeRegex(UNTRUSTED_CLOSE)}`, "u");
  return prompt.replace(article, `${UNTRUSTED_OPEN}\n[article text]\n${UNTRUSTED_CLOSE}`);
}

async function readIfPresent(path: string): Promise<unknown> {
  return await Bun.file(path).exists() ? readJson(path) : null;
}

/** The summary call's writing rate, or null when the call recorded no writing time. */
export function writingRate(call: { output_tokens: number; decode_ms: number } | null): number | null {
  return call === null || call.decode_ms === 0 ? null : Math.round(call.output_tokens / call.decode_ms * 100_000) / 100;
}

/** One article's production answer from its worker's artifacts, or null when production did not answer it. */
export async function readProductionAnswer(dir: string, article: Selected, lengthTemplate: string): Promise<ProductionAnswer | null> {
  if (article.worker_assignment === null) return null;
  const read = (folder: string, kind: string) =>
    readIfPresent(join(dir, `${folder}-${article.worker_assignment}`, `${article.item_id}.${kind}.json`));
  const [summary, record, health, capture] = await Promise.all([
    read("items", "summary"), read("items", "article"), read("items", "health"), read("captures", "summary"),
  ]);
  if (summary === null || record === null || health === null || capture === null) return null;
  const answer = SummarySchema.parse(summary);
  if (answer.status !== "ok" || answer.title === null || answer.summary === null) return null;
  const row = ItemHealthRowSchema.parse(health);
  const { prompt } = CaptureSchema.parse(capture);
  const stored = ArticleSchema.parse(record);
  return {
    length_line: readLengthLine(prompt, lengthTemplate),
    reference: {
      model_id: answer.model_id, title: answer.title, summary: answer.summary, stances: answer.stances,
      tags: "tags" in stored ? stored.tags : stored.lenses, prompt: withoutArticleText(prompt),
      summary_ms: row.summary_ms, decode_tokens_per_s: writingRate(answer.call_2),
      ...await readWorkerMachine(join(dir, `work-receipts-${article.worker_assignment}`)),
    },
  };
}

async function gh(args: string[]): Promise<string> {
  const child = Bun.spawn(["gh", ...args], { stdout: "pipe", stderr: "inherit" });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`gh ${args.slice(0, 2).join(" ")} failed`);
  return output.trim();
}

/** Download one digest run's selected articles and its workers' answers into `dir`; no run means the latest. */
async function fetchDigestRun(repository: string, requested: string, dir: string): Promise<string> {
  const run = RunIdSchema.parse(requested || await gh(["run", "list", "-R", repository, "--workflow", DIGEST_WORKFLOW,
    "--branch", "main", "--status", "success", "--limit", "1", "--json", "databaseId", "--jq", ".[0].databaseId"]));
  const names = (await gh(["api", "--paginate", `repos/${repository}/actions/runs/${run}/artifacts?per_page=100`,
    "--jq", ".artifacts[] | select(.expired | not) | .name"])).split("\n");
  const planner = names.filter(name => name.startsWith(`planner-article-text-${run}-`)).sort().at(-1);
  if (!planner) throw new Error(`Digest run ${run} has no selected-article artifact; it may have expired.`);
  // A single named artifact lands straight in its folder; patterns give each artifact its own.
  await gh(["run", "download", run, "-R", repository, "-n", planner, "-D", join(dir, "planner")]);
  await gh(["run", "download", run, "-R", repository,
    "-p", "items-*", "-p", "captures-*", "-p", "work-receipts-*", "-D", dir]);
  return run;
}

export async function pickDigestArticles(dir: string, settings: TestSettings, lengthTemplate: string): Promise<TestArticle[]> {
  const selected = DigestSelectedArticlesArtifactSchema.parse(await readJson(join(dir, "planner", "selected-articles.json")));
  const chosen = await chooseArticles(selected.articles, settings,
    article => readProductionAnswer(dir, article, lengthTemplate));
  if (chosen.length === 0) throw new Error(`No article of run ${selected.run_id} has a production answer within the limit.`);
  return chosen.map(({ article, answer }): TestArticle => ({
    id: article.item_id, source: "digest", title: article.title, text: article.article_text,
    url: article.canonical_url, publisher: article.publisher_id, published_at: article.published_at,
    length_line: answer.length_line, reference: answer.reference,
  }));
}

/** The operator's typed article when there is one, else the digest's median-length articles. */
async function pickArticles(root: string, requested: string, env: NodeJS.ProcessEnv): Promise<ArticleSet> {
  const settings = await loadTestSettings(root);
  const typed = await readTypedArticle(settings, env.GITHUB_EVENT_PATH);
  if (typed) return ArticleSetSchema.parse({ version: TEST_VERSION, digest_run_id: null, articles: [typed] });
  if (!env.GITHUB_REPOSITORY) throw new Error("Picking digest articles needs GITHUB_REPOSITORY.");
  const dir = join(root, "backend", "var", "small-model-tests", "digest");
  const run = await fetchDigestRun(env.GITHUB_REPOSITORY, requested, dir);
  const app = LengthPromptSchema.parse(await readJson(join(root, "config", "idhazh.json")));
  const template = await readFile(join(root, "config", app.prompt_files.request_summary_length), "utf8");
  return ArticleSetSchema.parse({
    version: TEST_VERSION, digest_run_id: run, articles: await pickDigestArticles(dir, settings, template),
  });
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2), strict: true, allowPositionals: false,
    options: { out: { type: "string" }, "digest-run": { type: "string" } },
  });
  if (!values.out) throw new Error("Usage: --out <directory> [--digest-run <run id>]");
  const set = await pickArticles(process.cwd(), values["digest-run"] ?? "", process.env);
  const out = resolve(values.out);
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "articles.json"), JSON.stringify(set, null, 2));
  const list = set.articles.map(article => `- ${escapeText(article.title)} (${article.text.length} characters)`).join("\n");
  const heading = `## Articles under test${set.digest_run_id ? ` (digest run ${set.digest_run_id})` : ""}\n\n${list}\n`;
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, heading);
  process.stdout.write(`${heading}\n`);
}
