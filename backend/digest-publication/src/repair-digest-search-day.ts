/** When does a closed digest day need its whole search vector block replaced? */
import {
  DIGEST_DAY_VERSION, DigestDateSchema, DigestDaySchema, type DigestDay,
} from "@idhazh/common-contracts/schemas/digest-day";
import type { SearchBinding } from "@idhazh/text-encoder/search-contracts";
import {
  encodeDigestSearchWithBinding, prepareDigestSearch, type DigestSearchInput,
} from "./encode-digest-search-vectors";
import { packDigestVectors, SEARCH_DIMENSIONS, SEARCH_DTYPE } from "./pack-digest-vectors";

function parseUtcDay(value: string): string {
  const date = DigestDateSchema.parse(value);
  const instant = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(instant.valueOf()) || instant.getUTCFullYear() < 1
    || instant.toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid UTC day: ${date}`);
  }
  return date;
}

export function readBackfillDates(values: readonly string[], today: string): string[] {
  const current = parseUtcDay(today);
  const dates = [...new Set(values.map(parseUtcDay))].sort();
  if (dates.length === 0) throw new Error("Name at least one UTC day");
  const future = dates.find(date => date > current);
  if (future !== undefined) throw new Error(`Backfill day is after today: ${future} > ${current}`);
  return dates;
}

export async function repairDigestSearchDay(input: Omit<DigestSearchInput, "date" | "items" | "retained"> & {
  day: DigestDay;
  today: string;
  binding: SearchBinding;
}): Promise<DigestDay | null> {
  if (input.day.date >= input.today) return null;
  const search = {
    root: input.root, date: input.day.date, items: input.day.items, retained: null,
    operation: input.operation, signal: input.signal,
  };
  const prepared = await prepareDigestSearch(search);
  const earned = prepared.selection.selected.map(item => item.item_id);
  const previous = input.day.embeddings;
  if (previous === null ? earned.length === 0 : (
    previous.model_id === prepared.modelId && previous.dimensions === SEARCH_DIMENSIONS
    && previous.dtype === SEARCH_DTYPE && Object.keys(previous.vectors).length === earned.length
    && earned.every(id => Object.hasOwn(previous.vectors, id))
  )) return null;
  if (input.day.items.length === 0) {
    throw new Error(`${input.day.date}: cannot repair an incompatible vector block without items`);
  }

  const encoded = earned.length === 0 ? null : await encodeDigestSearchWithBinding(search, input.binding);
  const embeddings = encoded === null
    ? packDigestVectors([], [], { model_id: prepared.modelId })
    : encoded.status === "encoded" ? encoded.embeddings : null;
  if (embeddings === null || Object.keys(embeddings.vectors).length !== earned.length
    || !earned.every(id => Object.hasOwn(embeddings.vectors, id))) {
    throw new Error(`${input.day.date}: the search encoder did not return every earned vector`);
  }
  return DigestDaySchema.parse({ ...input.day, version: DIGEST_DAY_VERSION, embeddings });
}
