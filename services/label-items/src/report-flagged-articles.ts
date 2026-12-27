/** What does a finished extraction's text report about its quality, for a person choosing what to sample? */
import type { ReferenceQualityFlag } from "./declare-reference-rows";
import { flagsOf, nearDuplicates, sketchText, wordsOf } from "./flag-article-text";
import type { TextLimits } from "./flag-article-text";
import { formatShare, report } from "./format-report";
import type { Report } from "./format-report";
import { readJson } from "./read-reference-files";
import { splitWords } from "./split-article-text";

type Article = { url_key: string; publisher: string; text: string; status: string };

const WIDTH = 26;

export async function reportFlaggedArticles(extraction: string, limits: TextLimits, examples: number): Promise<Report> {
  const rows = (await readJson(extraction) as Article[]).filter(row => row.status === "ok" && row.text);
  const unique = new Map<string, Article>();
  for (const row of rows) if (!unique.has(row.url_key)) unique.set(row.url_key, row);
  const articles = [...unique.values()];
  const raised = new Map<string, ReferenceQualityFlag[]>();
  for (const row of articles) {
    const found = flagsOf(row.text, limits);
    if (found.length > 0) raised.set(row.url_key, found);
  }
  const twins = nearDuplicates(
    new Map(articles.map(row => [row.url_key, sketchText(row.text)])), limits.near_duplicate_jaccard,
  );
  for (const row of articles) {
    if (twins.has(row.url_key)) raised.set(row.url_key, [...raised.get(row.url_key) ?? [], "near_duplicate"]);
  }
  // Flags are listed in the order first raised: the text checks before articles flagged only as copies.
  const counted = new Map<ReferenceQualityFlag, number>();
  for (const flags of raised.values()) for (const flag of flags) counted.set(flag, (counted.get(flag) ?? 0) + 1);

  const column = (label: string, value: number) => `${label.padEnd(WIDTH)} ${value}`;
  const lines = [
    column("articles read", articles.length),
    column("articles with no flag", articles.length - raised.size),
    column("articles flagged", raised.size),
    "",
  ];
  for (const [flag, count] of [...counted].sort((a, b) => b[1] - a[1])) {
    const share = formatShare(100 * count / articles.length, 1).padStart(4);
    lines.push(`  ${flag.padEnd(WIDTH - 2)} ${String(count).padStart(5)}   ${share}% of articles`);
  }
  const totals = new Map<string, number>();
  const byPublisher = new Map<string, number>();
  for (const row of articles) {
    totals.set(row.publisher, (totals.get(row.publisher) ?? 0) + 1);
    if (raised.has(row.url_key)) byPublisher.set(row.publisher, (byPublisher.get(row.publisher) ?? 0) + 1);
  }
  const ranked = [...totals].map(([name, total]) => [name, byPublisher.get(name) ?? 0, total] as const)
    .sort((a, b) => b[1] / b[2] - a[1] / a[2] || b[2] - a[2]);
  lines.push("", "worst publishers by flagged share:");
  for (const [name, bad, total] of ranked.slice(0, 10)) {
    const share = formatShare(100 * bad / total, 0).padStart(4);
    lines.push(`  ${name.padEnd(WIDTH - 2)} ${String(bad).padStart(4)} of ${String(total).padEnd(4)} ${share}%`);
  }
  lines.push("");
  for (const flag of counted.keys()) {
    lines.push(`--- ${flag} ---`);
    for (const row of articles.filter(row => raised.get(row.url_key)?.includes(flag)).slice(0, examples)) {
      const opening = [...splitWords(row.text).join(" ")].slice(0, 90).join("");
      lines.push(`  ${row.publisher.padEnd(20)} ${String(wordsOf(row.text).length).padStart(6)}w  ${opening}`);
    }
  }
  return report(lines);
}
