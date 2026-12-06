/** Freeze the chosen edition, summaries and exact shared prompts before either worker starts. */
import { randomInt, randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { briefsSchema, dateSchema, digestSchema, IllustratorError, itemIdSchema, sha256 } from "./declare-batch";
import type { Digest, FrozenBatch, PreparedPrompt, SceneBrief, StoryTask } from "./declare-batch";
import type { LoadedSettings, PromptProfile } from "./load-settings";

type Edition = { digest: Digest; sha256: string };
export type BatchOptions = {
  digestRoot: string;
  date?: string;
  count?: number;
  minSummaryWords?: number;
  itemIds?: readonly string[];
  promptProfile?: string;
  briefs?: unknown;
  now?: Date;
};

export function summarizeExcerpt(summary: string, limit: number) {
  const words = [...summary.matchAll(/\S+/gu)];
  const last = words[limit - 1];
  const excerpt = words.length > limit && last ? summary.slice(0, last.index + last[0].length) : summary;
  return { excerpt, sourceWords: words.length, excerptWords: Math.min(words.length, limit) };
}

function plainText(value: string): string {
  return value.replace(/[<>]|\p{Cc}|\p{Cf}/gu, " ").replace(/\s+/gu, " ").trim();
}

function renderPrompt(
  profile: PromptProfile, name: string, item: Digest["items"][number],
  excerpt: string, brief: SceneBrief | undefined, settings: LoadedSettings,
): PreparedPrompt {
  const { max_prompt_bytes: bytes, max_prompt_words: words } = settings.batch;
  const fits = (value: string) => value.length > 0 && Buffer.byteLength(value) <= bytes && value.split(/\s+/u).length <= words;
  const render = (title: string, content: string, scene: string) => profile.template
    .replace(/\{\{title\}\}|\{\{excerpt\}\}|\{\{scene\}\}/g, slot => (
      slot === "{{title}}" ? title : slot === "{{excerpt}}" ? content : scene
    )).replace(/\s+/gu, " ").trim();
  let text: string;
  if (brief?.kind === "policy-satire") {
    if (!excerpt.includes(brief.support) || /[<>]|\p{Cc}|\p{Cf}/u.test(brief.scene)) {
      throw new IllustratorError(`Brief for ${item.item_id} must be plain text supported by its summary excerpt.`);
    }
    text = render("", "", plainText(brief.scene));
  } else {
    const titleWords = plainText(item.title).split(" ");
    const excerptWords = plainText(excerpt).split(" ", words);
    text = render(titleWords.slice(0, words).join(" "), excerptWords.join(" "), "");
    while (!fits(text) && excerptWords.length) {
      excerptWords.pop();
      text = render(titleWords.slice(0, words).join(" "), excerptWords.join(" "), "");
    }
    const shortenedTitle = titleWords.slice(0, words);
    while (!fits(text) && shortenedTitle.length) {
      shortenedTitle.pop();
      text = render(shortenedTitle.join(" "), "", "");
    }
    const needsTitle = profile.template.includes("{{title}}");
    const needsExcerpt = profile.template.includes("{{excerpt}}") && !needsTitle;
    if ((needsTitle && !shortenedTitle.join(" ")) || (needsExcerpt && !excerptWords.join(" "))) {
      throw new IllustratorError(`No story text fits prompt profile ${name} for ${item.item_id}.`);
    }
  }
  if (!fits(text)) throw new IllustratorError(`Prompt profile ${name} exceeds the shared budget for ${item.item_id}.`);
  return { text, sha256: sha256(text), profile: name, templateSha256: profile.sha256 };
}

async function readEdition(root: string, day: string, maxBytes: number): Promise<Edition | null> {
  const path = join(root, day.slice(0, 4), day.slice(5, 7), day.slice(8), "digest.json");
  const file = await open(path, "r").catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw new IllustratorError(`Cannot open the ${day} UTC digest.`, { cause: error });
  });
  if (!file) return null;
  try {
    const data = Buffer.alloc(maxBytes + 1);
    let size = 0;
    while (size < data.length) {
      const { bytesRead } = await file.read(data, size, data.length - size, null);
      if (bytesRead === 0) break;
      size += bytesRead;
    }
    if (size > maxBytes) throw new IllustratorError(`The ${day} UTC digest exceeds the input size limit.`);
    const bytes = data.subarray(0, size);
    const parsed = digestSchema.safeParse(JSON.parse(bytes.toString("utf8")));
    if (!parsed.success || parsed.data.date !== day) throw new IllustratorError(`Invalid ${day} UTC digest.`);
    return { digest: parsed.data, sha256: sha256(bytes) };
  } catch (error) {
    if (error instanceof IllustratorError) throw error;
    throw new IllustratorError(`Cannot read the ${day} UTC digest as JSON.`, { cause: error });
  } finally {
    await file.close();
  }
}

export function digestDays(now: Date, date?: string): readonly string[] {
  const today = now.toISOString().slice(0, 10);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (date !== undefined && !dateSchema.safeParse(date).success) {
    throw new IllustratorError("Select a valid UTC date in YYYY-MM-DD form.");
  }
  return date === undefined ? [today, yesterday] : [date];
}

export async function prepareBatch(settings: LoadedSettings, options: BatchOptions): Promise<FrozenBatch> {
  const now = options.now ?? new Date();
  const startedAt = now.toISOString();
  const days = digestDays(now, options.date);
  const itemIds = options.itemIds ?? [];
  if (itemIds.some(id => !itemIdSchema.safeParse(id).success) || new Set(itemIds).size !== itemIds.length ||
      (itemIds.length > 0 && options.count !== undefined)) {
    throw new IllustratorError("Use distinct valid item IDs or a sample count, not both.");
  }
  const requested = itemIds.length > 0 ? itemIds.length : options.count ?? settings.batch.default_count;
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > settings.batch.max_count) {
    throw new IllustratorError(`Select between 1 and ${settings.batch.max_count} stories.`);
  }
  const minWords = options.minSummaryWords ?? 0;
  if (!Number.isSafeInteger(minWords) || minWords < 0 || (minWords !== 0 && itemIds.length > 0)) {
    throw new IllustratorError("Minimum summary words must be nonnegative and applies to automatic samples.");
  }
  const profileId = options.promptProfile ?? settings.default_prompt;
  const profile = settings.templates.get(profileId);
  if (profile?.treatment !== "illustration") throw new IllustratorError("Select a configured illustration prompt profile.");
  const rawBriefs = briefsSchema.safeParse(options.briefs ?? []);
  if (!rawBriefs.success || rawBriefs.data.length > requested ||
      new Set(rawBriefs.data.map(brief => brief.item_id)).size !== rawBriefs.data.length) {
    throw new IllustratorError("Supply at most one valid scene brief per selected item.");
  }

  let edition: Edition | null = null;
  for (const day of days) {
    const candidate = await readEdition(options.digestRoot, day, settings.batch.max_digest_bytes);
    if (candidate === null) continue;
    if (minWords > 0) {
      candidate.digest.items = candidate.digest.items.filter(item => (item.summary.match(/\S+/gu)?.length ?? 0) >= minWords);
    }
    if (itemIds.length ? itemIds.every(id => candidate.digest.items.some(item => item.item_id === id))
      : candidate.digest.items.length >= requested) {
      edition = candidate;
      break;
    }
    if (candidate.digest.items.length && !itemIds.length && edition === null) edition = candidate;
  }
  if (itemIds.length > 0 && edition === null) {
    throw new IllustratorError("One or more requested item IDs are absent from a single eligible edition.");
  }
  const items = edition?.digest.items ?? [];
  const byId = new Map(items.map(item => [item.item_id, item]));
  const selection = itemIds.length > 0 ? itemIds.map(id => {
    const item = byId.get(id);
    if (!item) throw new IllustratorError(`Item ${id} is absent from the selected edition.`);
    return item;
  }) : items.slice(0, requested);
  const briefs = new Map(rawBriefs.data.map(brief => [brief.item_id, brief]));
  if ([...briefs.keys()].some(id => !selection.some(item => item.item_id === id))) {
    throw new IllustratorError("A scene brief names an item outside this batch.");
  }
  const tasks: StoryTask[] = selection.map((item, index) => {
    const summary = summarizeExcerpt(item.summary, settings.batch.max_summary_words);
    const common = {
      ordinal: index + 1, itemId: item.item_id, title: item.title, outlet: item.source_name,
      publishedAt: item.published_at ?? null, ...summary, seed: randomInt(0x80000000),
    };
    const brief = briefs.get(item.item_id);
    if (brief?.kind === "hold") return Object.freeze({ ...common, treatment: "held", prompt: null, support: null });
    const name = brief?.prompt ?? profileId;
    const current = brief ? settings.templates.get(name) : profile;
    if (!current || (brief && current.treatment !== "policy-satire")) {
      throw new IllustratorError(`Select a configured policy-satire prompt for ${item.item_id}.`);
    }
    const prompt = Object.freeze(renderPrompt(current, name, item, summary.excerpt, brief, settings));
    return current.treatment === "policy-satire"
      ? Object.freeze({ ...common, treatment: "policy-satire", prompt, support: brief?.support ?? null })
      : Object.freeze({ ...common, treatment: "illustration", prompt, support: null });
  });
  const sourceNote = edition === null ? "No usable edition at the requested UTC date(s)."
    : options.date === undefined && edition.digest.date === days[1] ? "Used yesterday's UTC edition."
      : "Used the selected UTC edition.";
  return Object.freeze({
    runId: randomUUID(), startedAt, requested, sourceNote,
    digest: edition ? Object.freeze({ day: edition.digest.date, version: edition.digest.version, sha256: edition.sha256 }) : null,
    tasks: Object.freeze(tasks),
  });
}
