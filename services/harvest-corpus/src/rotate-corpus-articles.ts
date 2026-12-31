/** Which qualified replacements improve the bounded collection at this UTC instant? */
import { ROLLING_CORPUS_VERSION, SCORED_CORPUS_ROW_VERSION } from "./declare-rolling-corpus";
import type { RollingCorpusRow, RotationCredit, ScoredCorpusRow } from "./declare-rolling-corpus";
import { rankCorpusEvictions } from "./rank-corpus-evictions";

const DAY_MS = 24 * 60 * 60 * 1000;

export type RollingCandidate = {
  row: Omit<ScoredCorpusRow, "version" | "admitted_at">;
  substanceWords: number;
};
export type RotationPolicy = {
  capacityRows: number;
  residenceDays: number;
  graceDays: number;
  headroomRows: number;
  minSubstanceWords: number;
  nearCopyShare: number;
  probeWords: number;
  phraseWords: number;
};

function normalized(text: string) {
  return text.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
}

// Repeated consecutive phrases distinguish copied prose from different reporting on one topic.
function edgePhrases(body: string, probeWords: number, phraseWords: number): Set<string> {
  const words = body.split(" ");
  const phrases = new Set<string>();
  for (const edge of [words.slice(0, probeWords), words.slice(-probeWords)]) {
    for (let index = 0; index + phraseWords <= edge.length; index++) {
      phrases.add(edge.slice(index, index + phraseWords).join(" "));
    }
  }
  return phrases;
}

function share(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  let match = 0;
  for (const phrase of left) if (right.has(phrase)) match++;
  return match / Math.max(left.size, right.size);
}

function qualityPoints(row: RollingCorpusRow | RollingCandidate["row"]): number {
  return ("substance_score" in row ? row.substance_score : row.substance_share) ?? 0;
}

export function rotateCorpusArticles(input: {
  residents: readonly RollingCorpusRow[];
  candidates: readonly RollingCandidate[];
  policy: RotationPolicy;
  credit: RotationCredit | null;
  now: string;
  force: boolean;
  signal: AbortSignal;
}) {
  const { policy, now, force, signal } = input;
  const nowMs = Date.parse(now);
  const dayAllowance = policy.capacityRows / policy.residenceDays;
  const elapsed = input.credit === null ? 0 : Math.max(0, nowMs - Date.parse(input.credit.accounted_at));
  const burst = Math.max(1, dayAllowance);
  let available = Math.min(burst, (input.credit?.available ?? burst) + dayAllowance * elapsed / DAY_MS);
  const members = new Set(input.residents);
  const originals = new Set(input.residents);
  const knownBodies = new Map<string, RollingCorpusRow>();
  const urls = new Map<string, RollingCorpusRow>();
  const publishers = new Map<string, number>();
  const bins = new Map<string, Set<RollingCorpusRow>>();
  const phrases = new Map<RollingCorpusRow, Set<string>>();
  const bodyByRow = new Map<RollingCorpusRow, string>();
  function indexRow(row: RollingCorpusRow) {
    const body = normalized(row.text);
    bodyByRow.set(row, body);
    knownBodies.set(body, row);
    if (row.url_key !== null) urls.set(row.url_key, row);
    if (row.publisher_id !== null) publishers.set(row.publisher_id, (publishers.get(row.publisher_id) ?? 0) + 1);
    const sample = edgePhrases(body, policy.probeWords, policy.phraseWords);
    phrases.set(row, sample);
    for (const phrase of sample) {
      const bin = bins.get(phrase) ?? new Set<RollingCorpusRow>();
      bin.add(row);
      bins.set(phrase, bin);
    }
  }
  function remove(row: RollingCorpusRow) {
    members.delete(row);
    const body = bodyByRow.get(row)!;
    if (knownBodies.get(body) === row) knownBodies.delete(body);
    if (row.url_key !== null) urls.delete(row.url_key);
    if (row.publisher_id !== null) publishers.set(row.publisher_id, (publishers.get(row.publisher_id) ?? 1) - 1);
    for (const phrase of phrases.get(row)!) bins.get(phrase)!.delete(row);
  }
  let newRows = 0, evictedRows = 0, duplicates = 0, qualityRejected = 0;
  for (const row of input.residents) {
    signal.throwIfAborted();
    if (knownBodies.has(normalized(row.text))) {
      members.delete(row);
      evictedRows++;
    } else indexRow(row);
  }
  const publisherCount = (key: string | null) => key === null ? 0 : publishers.get(key) ?? 0;
  const age = (row: RollingCorpusRow) => (nowMs - Date.parse(row.admitted_at)) / DAY_MS;
  const basePriority = (row: RollingCorpusRow) => qualityPoints(row) - age(row) / policy.residenceDays;
  const publisherPenalty = (publisher: string | null) => publisherCount(publisher) / policy.capacityRows;
  const priority = (row: RollingCorpusRow) => basePriority(row) - publisherPenalty(row.publisher_id);
  let pickEviction: ReturnType<typeof rankCorpusEvictions> | undefined;
  const weakest = () => (pickEviction ??= rankCorpusEvictions({
    originals, members, basePriority, publisherPenalty, signal,
  }))();

  const remaining = [...input.candidates];
  while (remaining.length > 0) {
    signal.throwIfAborted();
    remaining.sort((left, right) =>
      qualityPoints(right.row) - qualityPoints(left.row)
      || publisherCount(left.row.publisher_id) - publisherCount(right.row.publisher_id)
      || (right.row.captured_at ?? "").localeCompare(left.row.captured_at ?? ""));
    const candidate = remaining.shift()!;
    const body = normalized(candidate.row.text);
    if (knownBodies.has(body)) { duplicates++; continue; }
    if (!force && candidate.substanceWords < policy.minSubstanceWords) { qualityRejected++; continue; }
    const sameAddress = candidate.row.url_key === null ? undefined : urls.get(candidate.row.url_key);
    const sample = edgePhrases(body, policy.probeWords, policy.phraseWords);
    const matches = new Set<RollingCorpusRow>();
    for (const phrase of sample) for (const row of bins.get(phrase) ?? []) matches.add(row);
    const copied = [...matches].some(row => row !== sameAddress && share(sample, phrases.get(row)!) >= policy.nearCopyShare);
    if (copied) { duplicates++; continue; }
    if (sameAddress !== undefined && (!originals.has(sameAddress) || (!force &&
      (candidate.row.captured_at ?? "") <= (sameAddress.captured_at ?? "")))) { duplicates++; continue; }
    const full = members.size >= policy.capacityRows;
    const victim = sameAddress ?? (full && (force || available >= 1) ? weakest() : undefined);
    if (full && victim === undefined) continue;
    const row: ScoredCorpusRow = { ...candidate.row, version: SCORED_CORPUS_ROW_VERSION, admitted_at: now };
    if (victim !== undefined && sameAddress === undefined && !force && priority(row) < priority(victim)) continue;
    if (victim !== undefined) {
      remove(victim);
      evictedRows++;
      if (sameAddress === undefined && !force) available -= 1;
    }
    members.add(row);
    indexRow(row);
    newRows++;
  }

  // Leave limited space when old articles outlast the grace window and nothing qualified to refill it.
  while (!force && available >= 1 && members.size > policy.capacityRows - policy.headroomRows) {
    signal.throwIfAborted();
    const victim = weakest();
    if (victim === undefined || age(victim) <= policy.residenceDays + policy.graceDays) break;
    remove(victim);
    available -= 1;
    evictedRows++;
  }
  return { members, newRows, evictedRows, duplicates, qualityRejected,
    credit: { version: ROLLING_CORPUS_VERSION, accounted_at: now, available } as RotationCredit };
}
