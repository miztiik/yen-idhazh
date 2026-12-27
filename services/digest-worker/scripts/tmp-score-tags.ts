/** Which recent published articles score highest against each active tag, and what does each bar admit? */
import { createRootContext } from "@idhazh/common-contracts";
import { SEARCH_BINDING_VARIABLE, SearchBindingSchema } from "@idhazh/text-encoder/search-contracts";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deriveDigestItemId } from "../../../packages/common-contracts/src/derive-digest-item-id";
import { buildDigestLabelInput, readDigestLabelSettings } from "../src/classify-digest-labels";
import { requestDigestSearch } from "../src/request-digest-search";

const DAYS = ["17", "18", "19", "20", "21", "22", "23", "24", "25", "26"].map(day => `2026-12-${day}`);
const BARS = [0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6];
const root = process.cwd();
const read = async (...parts: string[]) => JSON.parse(await readFile(join(root, ...parts), "utf8"));

async function readCorpusTexts(): Promise<Map<string, string>> {
  const meta = await read("corpus", "harvested-articles", "corpus.meta.json");
  const texts = new Map<string, string>();
  for (const part of meta.parts) {
    const body = await readFile(join(root, "corpus", "harvested-articles", "active", `${part.sha256}.jsonl`), "utf8");
    for (const line of body.split("\n").filter(Boolean)) {
      const row = JSON.parse(line);
      texts.set(deriveDigestItemId(row.url_key), row.text);
    }
  }
  return texts;
}

const normalize = (text: string) => ` ${text.toLowerCase().match(/[a-z0-9]+/g)?.join(" ") ?? ""} `;
const clip = (text: string, size: number) => (text ?? "").replace(/\s+/g, " ").slice(0, size);

const corpus = await readCorpusTexts();
const articles = new Map<string, { item_id: string; title: string; text: string; summary: string; day: string; full: boolean }>();
for (const day of DAYS) {
  const published = await read("frontend", "public", "digest", ...day.split("-"), "digest.json");
  for (const item of published.items) {
    if (articles.has(item.item_id)) continue;
    const full = corpus.get(item.item_id);
    articles.set(item.item_id, {
      item_id: item.item_id, title: item.title ?? "", summary: item.summary ?? "",
      text: full ?? item.summary ?? "", day, full: full !== undefined,
    });
  }
}
const list = [...articles.values()];
const settings = await readDigestLabelSettings(root);
const binding = SearchBindingSchema.parse(JSON.parse(process.env[SEARCH_BINDING_VARIABLE]!));
const vectors = await requestDigestSearch({
  root, binding, maxTokens: settings.max_tokens, signal: new AbortController().signal,
  operation: createRootContext(), traceName: "analyze",
  texts: [
    ...settings.sections.targets.map(target => target.text),
    ...settings.tags.targets.map(target => target.text),
    ...list.map(article => `${article.title}. ${article.text}`),
  ],
});
const batch = buildDigestLabelInput(settings, list, vectors);
const taxonomy = await read("config", "taxonomy.json");

const lines: string[] = [`articles ${list.length}, with full text ${list.filter(a => a.full).length}, days ${DAYS[0]}..${DAYS.at(-1)}`];
const json: Record<string, unknown> = {};
for (const tag of settings.tags.targets) {
  const keywords: string[] = taxonomy.tags.find((entry: { id: string }) => entry.id === tag.id).keywords;
  const scored = list.map((article, index) => {
    const item = batch.items[index]!;
    if (item.kind !== "semantic") throw new Error("expected semantic scores");
    const haystack = normalize(`${article.title} ${article.text}`);
    return {
      score: item.tags[tag.id]!, keyword: keywords.some(word => haystack.includes(normalize(word))),
      day: article.day, full: article.full, title: clip(article.title, 120), summary: clip(article.summary, 260),
    };
  }).sort((a, b) => b.score - a.score);
  json[tag.id] = scored.slice(0, 150);
  const hit = scored.filter(row => row.keyword);
  lines.push("", `=== ${tag.id}: "${tag.text}"`,
    `bars ${BARS.map(bar => `${bar}:${scored.filter(r => r.score >= bar).length}(kw ${hit.filter(r => r.score >= bar).length})`).join(" ")}; keyword hits ${hit.length}`);
  const line = (row: (typeof scored)[number]) =>
    `${row.score.toFixed(3)} ${row.keyword ? "K" : "-"}${row.full ? "F" : "s"} ${row.day.slice(8)} | ${row.title} | ${row.summary}`;
  lines.push("-- top 40", ...scored.slice(0, 40).map(line));
  for (const bar of [0.5, 0.45, 0.4, 0.35, 0.3]) {
    const above = scored.filter(row => row.score >= bar);
    lines.push(`-- the 12 lowest at or above ${bar}`, ...above.slice(-12).map(line));
  }
}
await writeFile(join(root, "tmp-tag-scores.txt"), `${lines.join("\n")}\n`, "utf8");
await writeFile(join(root, "tmp-tag-scores.json"), JSON.stringify(json), "utf8");
console.log(lines.filter(text => text.startsWith("articles") || text.startsWith("===") || text.startsWith("bars")).join("\n"));
