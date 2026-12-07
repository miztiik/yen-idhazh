/** Match named or singleton downloads without examining the rest of the artifact tree. */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { CouncilCell, CouncilSelection } from "@idhazh/common-contracts";
import {
  COUNCIL_DIRECTORY, councilShardSlots, PreparedWorkRefused, readCouncilFile,
} from "@idhazh/serve-pipeline-apis/council-files";

const incoming = `${COUNCIL_DIRECTORY}/incoming`;
const CONTROL_BYTES = 1_048_576;

export const cellBundle = (cell: CouncilCell) => `council-metrics-${cell.judge_id}-${cell.date}-${cell.shard}`;
export const plannerBundle = (selection: CouncilSelection) => `council-selection-${selection.anchor_date}`;
export const boundsBundle = (selection: CouncilSelection) => `council-bounds-${selection.run_id}-${selection.attempt}`;

export async function optionalCouncilControlFile(root: string, path: string) {
  try { return await readCouncilFile(root, path, undefined, CONTROL_BYTES); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export function plannerDownloadMarkers(selection: CouncilSelection) {
  return ["events/planner.jsonl", ...selection.judges.flatMap(judge => judge.dates.map(date => {
    const { invocation, receipt } = councilShardSlots(
      { ...selection, judge_id: judge.tenant, date, shard: 0, shards: judge.shards }, judge.status === "paused",
    );
    return `${invocation}/${receipt}`;
  }))];
}

export async function requireCouncilPlannerDownload(root: string, selection: CouncilSelection) {
  const name = plannerBundle(selection);
  const download = (await locateCouncilDownloads(root, new Map([[name, plannerDownloadMarkers(selection)]]))).get(name);
  if (download === undefined) throw new PreparedWorkRefused("No Council preparation download");
  return download;
}

export async function locateCouncilDownloads(
  root: string, expected: ReadonlyMap<string, readonly string[]>,
) {
  const known = new Map<string, string>();
  async function directory(path: string) {
    const info = await lstat(join(root, path), { throwIfNoEntry: false });
    if (info !== undefined && !info.isDirectory()) throw new PreparedWorkRefused("Invalid Council download directory");
    return info !== undefined;
  }
  for (const folder of ["backend", "backend/var", COUNCIL_DIRECTORY, incoming]) {
    if (!await directory(folder)) return known;
  }
  let singleton: string | undefined;
  for (const [name, markers] of expected) {
    const base = `${incoming}/${name}`;
    if (await directory(base)) known.set(name, base);
    if ((await Promise.all(markers.map(marker => optionalCouncilControlFile(root, `${incoming}/${marker}`))))
      .some(file => file !== undefined)) {
      if (singleton !== undefined) throw new PreparedWorkRefused("Two Council downloads share a singleton location");
      singleton = name;
    }
  }
  if (singleton !== undefined) {
    if (known.size !== 0) throw new PreparedWorkRefused("Mixed Council download layouts");
    known.set(singleton, incoming);
  }
  return known;
}
