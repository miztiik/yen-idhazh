/** How is one month of validated digest days projected into its search index? */
import { SearchIndexSchema } from "@idhazh/common-contracts/schemas/search-index";
import type { SearchIndex as MonthSearchIndex, SearchIndexEntry } from "@idhazh/common-contracts/schemas/search-index";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { z } from "zod";
import type {
  IncompatibleEmbeddingsWarningSchema, InvalidVectorWarningSchema,
} from "./declare-publication-warnings";
import {
  SEARCH_DIMENSIONS, SEARCH_DTYPE, SEARCH_VECTOR_SCALE, vectorBytes,
} from "./pack-digest-vectors";
import type { ConfiguredSearchEncoder, DigestEmbeddings } from "./pack-digest-vectors";

export interface SearchDay {
  date: string;
  items: readonly { item_id: string; title: string; vertical?: string | null }[];
  embeddings?: DigestEmbeddings | null;
}

export function buildMonthSearchIndex(
  month: string,
  days: readonly SearchDay[],
  encoder: ConfiguredSearchEncoder,
): { index: MonthSearchIndex; vectors: Uint8Array } {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("invalid index month");
  const ordered = [...days].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const newest = [...ordered].reverse().find((day) => day.embeddings && Object.keys(day.embeddings.vectors).length > 0)?.embeddings;
  const model_id = newest?.model_id ?? encoder.model_id;
  const dimensions = newest?.dimensions ?? SEARCH_DIMENSIONS;
  const dtype = newest?.dtype ?? SEARCH_DTYPE;
  const entries: SearchIndexEntry[] = [];
  const chunks: Uint8Array[] = [];
  let offset = 0;
  for (const day of ordered) {
    if (!day.date.startsWith(`${month}-`)) throw new Error("day is outside index month");
    const block = day.embeddings;
    const matches = block && block.model_id === model_id && block.dimensions === dimensions && block.dtype === dtype;
    if (block && !matches) {
      writeEventLine({
        event: "search-index.incompatible-embeddings", date: day.date, model_id: block.model_id,
        dimensions: block.dimensions, dtype: block.dtype,
      } satisfies z.infer<typeof IncompatibleEmbeddingsWarningSchema>);
    }
    for (const item of day.items) {
      const encoded = matches ? block.vectors[item.item_id] : undefined;
      const raw = encoded === undefined ? null : vectorBytes(encoded, dimensions);
      if (encoded !== undefined && raw === null) {
        writeEventLine({
          event: "search-index.invalid-vector", date: day.date, item_id: item.item_id, dimensions,
        } satisfies z.infer<typeof InvalidVectorWarningSchema>);
      }
      const entry: SearchIndexEntry = {
        date: day.date, item_id: item.item_id, title: item.title, vector: raw === null ? null : offset,
      };
      if (item.vertical != null) entry.vertical = item.vertical;
      entries.push(entry);
      if (raw !== null) {
        chunks.push(raw);
        offset += raw.length;
      }
    }
  }
  const vectors = new Uint8Array(offset);
  let position = 0;
  for (const chunk of chunks) {
    vectors.set(chunk, position);
    position += chunk.length;
  }
  const index = SearchIndexSchema.parse({ month, model_id, dimensions, dtype, scale: SEARCH_VECTOR_SCALE, entries });
  return { index, vectors };
}

/** Match the existing compact, sorted, ASCII-only JSON representation. */
export function serializeMonthSearchIndex(index: MonthSearchIndex): string {
  index = SearchIndexSchema.parse(index);
  const sorted = {
    dimensions: index.dimensions,
    dtype: index.dtype,
    entries: index.entries.map((entry) => ({
      date: entry.date, item_id: entry.item_id, title: entry.title, vector: entry.vector,
      ...(entry.vertical === undefined ? {} : { vertical: entry.vertical }),
    })),
    model_id: index.model_id,
    month: index.month,
    scale: index.scale,
    version: index.version,
  };
  return `${JSON.stringify(sorted).replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
}
