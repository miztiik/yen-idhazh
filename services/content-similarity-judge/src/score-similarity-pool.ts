/** Score eligible pairs of stored int8 vectors, keeping one pair per canonical address pair. */
import { compareText } from "./declare-similarity-preparation";
import { storyKey, compareHeadlines, type StoryKey } from "./compare-similarity-headlines";
import { containsPublishedAlnum } from "./similarity-unicode";
import type { DigestDay, DigestItem } from "./read-similarity-corpus";
import type { AssembleKnobs } from "./read-similarity-preparation-settings";
import { shaText } from "./similarity-digests";

export const SCORER_MODEL = "all-minilm-l6-v2-quantized";
export const ENCODER_REVISION = "2026-08-22";
export const clipScore = (score: number) => Math.max(-1, Math.min(1, score));

export type ScoredPair = {
  left: string; right: string; leftUrl: string; rightUrl: string;
  cosine: number; headline: boolean; score: number;
};
type PositionedItem = { item: DigestItem; day: string };
type VectorItem = {
  id: string; item: DigestItem; url: string; today: boolean; vector: Int8Array;
  norm: number; appeared: number | null; key: StoryKey | undefined;
};

function storedVector(encoded: string, width: number): Int8Array | undefined {
  // Python's strict base64 permits trailing padding on a full quantum, but no foreign alphabet.
  if (!/^[A-Za-z0-9+/]*={0,}$/.test(encoded)) return;
  const payload = encoded.replace(/=+$/, ""), remainder = payload.length % 4;
  if (remainder === 1 || (remainder > 0 && encoded.length !== payload.length + 4 - remainder)) return;
  const bytes = Buffer.from(encoded, "base64");
  return bytes.length === width ? new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : undefined;
}

function positionedVectors(today: DigestDay, earlier: readonly DigestDay[], groupTitles: boolean): VectorItem[] {
  const byId = new Map<string, PositionedItem>(today.items.map(item => [item.item_id, { item, day: today.date }]));
  for (const day of earlier) {
    for (const item of day.items) {
      if (!byId.has(item.item_id)) byId.set(item.item_id, { item, day: day.date });
    }
  }
  const scored: VectorItem[] = [];
  for (const day of [today, ...earlier]) {
    if (day.embeddings === null) continue;
    for (const [id, encoded] of Object.entries(day.embeddings.vectors)) {
      const held = byId.get(id);
      if (held?.day !== day.date || !containsPublishedAlnum(held.item.summary)) continue;
      const vector = storedVector(encoded, day.embeddings.dimensions);
      if (!vector) continue;
      const item = held.item;
      const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
      scored.push({
        id, item, vector, norm, url: shaText(item.source_url), today: day === today,
        appeared: item.published_at === null ? null : Date.parse(item.published_at) / 1_000,
        key: groupTitles ? storyKey(item.title) : undefined,
      });
    }
  }
  return scored.sort((a, b) => compareText(a.id, b.id));
}

export function scoreSimilarityPool(today: DigestDay, earlier: readonly DigestDay[], knobs: AssembleKnobs): ScoredPair[] {
  if (today.embeddings === null || Object.keys(today.embeddings.vectors).length === 0) return [];
  const items = positionedVectors(today, earlier, knobs.group_identical_titles);
  const distinct = new Map<string, { own: number; pair: ScoredPair }>();
  for (const [i, left] of items.entries()) {
    for (let j = i + 1; j < items.length; j++) {
      const right = items[j]!;
      const own = Number(left.today) + Number(right.today);
      if (own === 0 || left.item.source_name === right.item.source_name || left.item.source_url === right.item.source_url) continue;
      if (own === 1 && (left.appeared === null || right.appeared === null
        || Math.abs((left.appeared - right.appeared) / 3600) > knobs.same_story_window_hours)) continue;
      const comparison = compareHeadlines(left.key, right.key);
      if (comparison === "clash") continue;
      if (left.url === right.url) throw new Error("Similarity canonical article identities collide");
      const [leftUrl, rightUrl] = left.url < right.url ? [left.url, right.url] : [right.url, left.url];
      const key = leftUrl + rightUrl;
      if ((distinct.get(key)?.own ?? 0) >= own) continue;
      const width = Math.min(left.vector.length, right.vector.length);
      let dot = 0;
      for (let k = 0; k < width; k++) dot += left.vector[k]! * right.vector[k]!;
      const cosine = dot / (left.norm * right.norm);
      const headline = comparison === "match";
      distinct.set(key, {
        own, pair: { left: left.id, right: right.id, leftUrl, rightUrl, cosine, headline,
          score: headline ? 1 : knobs.same_story.cosine_weight * cosine },
      });
    }
  }
  return [...distinct.values()].map(({ pair }) => pair);
}
