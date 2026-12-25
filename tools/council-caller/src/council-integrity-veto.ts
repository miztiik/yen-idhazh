/** Stop the unchanged Council collector only on a verified current shard refusal. */
import { appendFile, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { COUNCIL_DIRECTORY, councilDestination, councilShardSlots, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { readDeliveredCouncilReadyReceipt, readIntegrityAdmission } from "./council-integrity-admission";
import {
  CouncilIntegrityRefusalSchema, councilIntegrityReceiptSlot, integrityClaimError, measureCouncilIntegrityOwner, sameFileBytes,
} from "./council-integrity-refusal";
import {
  integrityText, publicationRefusalEvents, readCouncilIntegrityBytes, verifyIntegrityTerminals,
} from "./council-integrity-terminals";
import { boundsBundle, cellBundle, locateCouncilDownloads, plannerBundle, plannerDownloadMarkers } from "./locate-council-downloads";

const REFUSAL_BYTES = 4096;
const collectorEventFile = `${COUNCIL_DIRECTORY}/outgoing/collector/events/collector.jsonl`;

export async function findCouncilIntegrityRefusal(
  root: string, env: NodeJS.ProcessEnv, downloads?: ReadonlyMap<string, string>,
) {
  if (env.GITHUB_JOB !== "save_council_results") return undefined;
  let admitted;
  try {
    const admission = await readIntegrityAdmission(root, env);
    if (admission === undefined) return undefined;
    const { selection, cells } = admission;
    const plannerName = plannerBundle(selection);
    const located = downloads ?? await locateCouncilDownloads(root, new Map<string, readonly string[]>([
      [plannerName, plannerDownloadMarkers(selection)], [boundsBundle(selection), []],
      ...cells.map(({ cell }) => [cellBundle(cell), [councilIntegrityReceiptSlot(cell)]] as const),
    ]));
    const planner = located.get(plannerName);
    if (planner === undefined) return undefined;
    admitted = { ...admission, planner, located };
  } catch {
    // Invalid workflow inputs or ambiguous downloads cannot corroborate a shard refusal.
    return undefined;
  }
  const { planner, located, cells, dates } = admitted;
  for (const { cell, trial } of cells) {
    const shard = located.get(cellBundle(cell));
    if (shard === undefined) continue;
    try {
      const raw = await readCouncilIntegrityBytes(root, `${shard}/${councilIntegrityReceiptSlot(cell)}`, REFUSAL_BYTES);
      const refusal = CouncilIntegrityRefusalSchema.parse(JSON.parse(integrityText(raw)));
      const { preparation_sha256, ...owner } = refusal.identity;
      if (refusal.trial !== trial || !isDeepStrictEqual(owner, cell)) continue;
      const { receipt, preparedBytes } = await readDeliveredCouncilReadyReceipt(root, planner, cell, trial);
      if (preparation_sha256 !== preparedBytes.sha256) continue;
      const { cause, expected } = refusal.evidence;
      if ((cause === "ready-receipt-bytes" && !sameFileBytes(expected, preparedBytes))
        || (cause === "prepared-input-bytes" && !receipt.files.some(file => sameFileBytes(file, expected)))
        || (cause === "worker-output-owner" && !sameFileBytes(expected, measureCouncilIntegrityOwner(refusal.identity)))) continue;
      const { event } = councilShardSlots(cell, trial);
      const events = await readCouncilIntegrityBytes(root, `${shard}/${event}`);
      if (!sameFileBytes(measureBytes(events), refusal.events)) continue;
      verifyIntegrityTerminals(events, cell, integrityClaimError(refusal));
      return { refusal, dates };
    } catch {
      // A missing, altered, or uncorroborated receipt cannot speak for any cell.
    }
  }
  return undefined;
}

export async function runCouncilIntegrityVeto(root: string, env: NodeJS.ProcessEnv): Promise<0 | 1> {
  const proven = await findCouncilIntegrityRefusal(root, env);
  if (proven === undefined) return 0;
  const events = publicationRefusalEvents(proven.refusal.identity.run_id, proven.dates);
  for (const line of events.trimEnd().split("\n")) writeEventLine(JSON.parse(line), line);
  if (env.COUNCIL_EVENT_FILE === collectorEventFile) {
    try {
      await writeFile(await councilDestination(root, collectorEventFile), events, { flag: "wx", mode: 0o600 });
    } catch {
      writeLogLine("::warning title=Council reporting::Could not file the integrity refusal in the collector event file");
    }
  }
  if (env.GITHUB_OUTPUT) {
    try { await appendFile(env.GITHUB_OUTPUT, "exit_code=1\n", "utf8"); }
    catch { writeLogLine("::warning title=Council reporting::Could not record the collector exit"); }
  }
  return 1;
}

if (import.meta.main) process.exitCode = await runCouncilIntegrityVeto(process.cwd(), process.env);
