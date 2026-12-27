/** Which candidate articles do the named UTC days offer the frozen set? */
import { join } from "node:path";
import { z } from "zod";
import { Sha256Schema } from "@idhazh/common-contracts";
import { canonicaliseAddress } from "./canonicalise-address";
import { findRegistrableDomain } from "./find-registrable-domain";
import { field, report } from "./format-report";
import type { Report } from "./format-report";
import { readDataset, readJson, readTextIfPresent } from "./read-reference-files";
import type { ReferenceKnobs } from "./read-reference-files";
import { compareCodePoints, splitLines, trimText } from "./split-article-text";
import { jsonLine, sha256Hex, shownPath, writeAtomically } from "./write-reference-files";

export const CANDIDATES_FILE = "candidates.jsonl";

export const CandidateSchema = z.object({
  url_key: Sha256Schema, canonical_url: z.string(), source_url: z.string(), domain: z.string(),
  source_id: z.string(), vertical: z.string(), published_date: z.string(), title: z.string(),
});
export type Candidate = z.infer<typeof CandidateSchema>;

type Day = { date?: string; items?: { source_url?: string; title?: string; source_id?: string; vertical?: string }[] };

/** Each named day's own file, never a neighbour's. */
export async function archiveCandidates(digestDir: string, days: readonly string[]): Promise<Candidate[]> {
  const found = new Map<string, Candidate>();
  for (const day of [...new Set(days)].sort()) {
    const payload = await readJson(join(digestDir, ...day.split("-"), "digest.json")) as Day;
    for (const item of payload.items ?? []) {
      if (!item.source_url || !item.title) continue;
      const canonical = canonicaliseAddress(item.source_url);
      const urlKey = sha256Hex(canonical);
      if (found.has(urlKey)) continue;
      found.set(urlKey, {
        url_key: urlKey, canonical_url: canonical, source_url: item.source_url,
        domain: findRegistrableDomain(canonical), source_id: String(item.source_id || "unknown"),
        vertical: String(item.vertical || "unknown"), published_date: String(payload.date || ""),
        title: String(item.title),
      });
    }
  }
  return [...found.values()].sort((a, b) => compareCodePoints(a.url_key, b.url_key));
}

/** Round-robin across domains in name order, so no outlet dominates and a re-run picks the same list. */
export function spreadAcrossDomains(candidates: readonly Candidate[], perDomain: number): Candidate[] {
  const buckets = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    buckets.set(candidate.domain, [...buckets.get(candidate.domain) ?? [], candidate]);
  }
  for (const bucket of buckets.values()) bucket.sort((a, b) => compareCodePoints(a.url_key, b.url_key));
  const domains = [...buckets.keys()].sort(compareCodePoints);
  const picked: Candidate[] = [];
  for (let depth = 0; depth < perDomain; depth += 1) {
    for (const domain of domains) {
      const candidate = buckets.get(domain)![depth];
      if (candidate !== undefined) picked.push(candidate);
    }
  }
  return picked;
}

export async function readCandidates(workDir: string): Promise<Candidate[]> {
  const body = await readTextIfPresent(join(workDir, CANDIDATES_FILE)) ?? "";
  return splitLines(body).filter(line => trimText(line) !== "").map(line => CandidateSchema.parse(JSON.parse(line)));
}

export async function planReferenceSet(input: {
  root: string; datasetDir: string; workDir: string; digestDir: string; days: readonly string[]; knobs: ReferenceKnobs;
}): Promise<Report> {
  const started = performance.now();
  const everything = await archiveCandidates(input.digestDir, input.days);
  const already = new Set((await readDataset(input.datasetDir)).map(row => row.url_key));
  const free = everything.filter(candidate => !already.has(candidate.url_key));
  const picked = spreadAcrossDomains(free, input.knobs.rows_per_domain_max);
  const path = join(input.workDir, CANDIDATES_FILE);
  await writeAtomically(path, picked.map(candidate => `${jsonLine(candidate)}\n`).join(""));
  return report([
    field("archive items read", everything.length),
    field("free to use", free.length),
    field("candidates, capped per domain", picked.length),
    field("domains they cover", new Set(picked.map(candidate => candidate.domain)).size),
    field("this read took", `${((performance.now() - started) / 1000).toFixed(1)} s`),
    `wrote ${shownPath(input.root, path)}`,
  ], picked.length > 0 ? 0 : 1);
}
