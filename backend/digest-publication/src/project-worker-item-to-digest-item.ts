/** How does one accepted worker article become a validated published digest item? */
import { DigestItemSchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import type { AssembleDigestDayInput } from "./digest-day-assembly.types";
import type { DigestWorkerItem } from "./read-digest-worker-items";
import { roundToEven } from "./round-to-even";
import { expectedDigestChartPath } from "./digest-chart-path";

type DigestItem = ReturnType<typeof DigestItemSchema.parse>;

function wholeSeconds(value: string): string {
  return `${value.slice(0, 19)}Z`;
}

function readerNote(article: NonNullable<DigestWorkerItem["article"]>): string | null {
  const notes: string[] = [];
  if (article.source_form === "abstract") notes.push("This is a summary of the source's abstract.");
  if (article.truncated) {
    const total = article.source_word_count;
    let shareNote = false;
    if (total !== null && total > 0) {
      const share = roundToEven(100 * article.word_count / total);
      if (share >= 1 && share <= 99) {
        notes.push(`We could only read the first ${share} percent of this page.`);
        shareNote = true;
      }
    }
    if (!shareNote) notes.push("We could only read the first part of this page.");
  }
  return notes.length === 0 ? null : notes.join(" ");
}

function bandFor(item: DigestWorkerItem, thresholds: AssembleDigestDayInput["bandThresholds"]): {
  band: "high" | "medium" | "low";
  band_reason: "not_scored" | "faithfulness" | null;
} {
  const score = item.evaluation?.hhem;
  if (score === undefined) return { band: "medium", band_reason: "not_scored" };
  if (score >= thresholds.band_high_min) return { band: "high", band_reason: null };
  if (score >= thresholds.band_medium_min) return { band: "medium", band_reason: "faithfulness" };
  return { band: "low", band_reason: "faithfulness" };
}

export function projectWorkerItemToDigestItem(
  worker: DigestWorkerItem,
  input: AssembleDigestDayInput,
): DigestItem | null {
  const { article, summary, selected, visual } = worker;
  if (article === null || article.status !== "ok" || summary === null || summary.status !== "ok") {
    return null;
  }
  const labels = "section_id" in article
    ? { section_id: article.section_id, tags: article.tags }
    : {
      vertical: article.vertical ?? null,
      desk: article.desk ?? null,
      secondary_desk: article.secondary_desk ?? null,
      lenses: article.lenses,
    };
  const plannedTime = selected.timing_at === null ? null : wholeSeconds(selected.timing_at);
  const timeSource = selected.timing_basis === "unavailable"
    ? "unknown"
    : selected.timing_basis === "published_at" ? "feed" : "first_seen";
  const visualItem = visual?.kind === "chart"
    ? {
      kind: visual.kind,
      state: visual.visual_state,
      data_path: visual.data_path,
      alt: visual.alt_text,
    }
    : null;
  if (visualItem?.data_path !== null && visualItem?.data_path !== undefined
    && visualItem.data_path !== expectedDigestChartPath(input.workers.selection.date, selected.item_id)) {
    throw new Error("worker chart path does not match the selected article and accounting date");
  }
  const stances = summary.stances === null
    ? null
    : Object.entries(summary.stances).map(([axis, value]) => ({ axis, value }));
  return DigestItemSchema.parse({
    ...labels,
    item_id: selected.item_id,
    title: summary.title || article.title || "Untitled item",
    source_url: article.canonical_url,
    source_id: article.source_id,
    source_name: input.sourceNames[article.source_id] ?? article.source_id,
    published_at: plannedTime,
    time_source: plannedTime === null ? "unknown" : timeSource,
    summary: summary.summary,
    article_kind: summary.article_kind,
    sentiment: summary.sentiment,
    stances,
    events: article.events,
    entities: article.entities,
    ...bandFor(worker, input.bandThresholds),
    source_form: article.source_form,
    reader_note: readerNote(article),
    truncated: article.truncated,
    introduced_by_run: 1,
    visual: visualItem,
    rank_score: selected.ratings.base_article_score + input.workers.selection.rank_offset,
  });
}
