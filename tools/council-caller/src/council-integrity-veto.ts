/** Stop the unchanged Council collector only on a verified current shard refusal. */
import { appendFile, writeFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { COUNCIL_DIRECTORY, councilDestination, councilShardSlots, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import {
  integrityIncoming, readDeliveredCouncilReadyReceipt, readIntegrityAdmission,
} from "./council-integrity-admission";
import {
  CouncilIntegrityRefusalSchema, councilIntegrityReceiptSlot, integrityClaimError, measureCouncilIntegrityOwner, sameFileBytes,
} from "./council-integrity-refusal";
import {
  integrityText, publicationRefusalEvents, readCouncilIntegrityBytes, verifyIntegrityTerminals,
} from "./council-integrity-terminals";

const REFUSAL_BYTES = 4096;
const collectorEventFile = `${COUNCIL_DIRECTORY}/outgoing/collector/events/collector.jsonl`;

export async function findCouncilIntegrityRefusal(
  root: string, env: NodeJS.ProcessEnv, downloads?: ReadonlyMap<string, string>,
) {
  if (env.GITHUB_JOB !== "save_council_results") return undefined;
  let admission: Awaited<ReturnType<typeof readIntegrityAdmission>>;
  try {
    admission = await readIntegrityAdmission(root, env);
  } catch {
    // Invalid workflow inputs remain the collector's responsibility; they are not shard evidence.
    return undefined;
  }
  if (admission === undefined) return undefined;
  const { anchor, cells, dates } = admission;
  for (const { cell, trial } of cells) {
    const name = `council-metrics-${cell.judge_id}-${cell.date}-${cell.shard}`;
    const shard = downloads === undefined ? `${integrityIncoming}/${name}` : downloads.get(name);
    const planner = downloads?.get(`council-selection-${anchor}`);
    if (shard === undefined || (downloads !== undefined && planner === undefined)) continue;
    try {
      const raw = await readCouncilIntegrityBytes(root, `${shard}/${councilIntegrityReceiptSlot(cell)}`, REFUSAL_BYTES);
      const refusal = CouncilIntegrityRefusalSchema.parse(JSON.parse(integrityText(raw)));
      const { preparation_sha256, ...owner } = refusal.identity;
      if (refusal.trial !== trial || !isDeepStrictEqual(owner, cell)) continue;
      const { receipt, preparedBytes } = await readDeliveredCouncilReadyReceipt(root, anchor, cell, trial, planner);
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
  process.stderr.write(events);
  if (env.COUNCIL_EVENT_FILE === collectorEventFile) {
    try {
      await writeFile(await councilDestination(root, collectorEventFile), events, { flag: "wx", mode: 0o600 });
    } catch {
      process.stderr.write("::warning title=Council reporting::Could not file the integrity refusal in the collector event file\n");
    }
  }
  if (env.GITHUB_OUTPUT) {
    try { await appendFile(env.GITHUB_OUTPUT, "exit_code=1\n", "utf8"); }
    catch { process.stderr.write("::warning title=Council reporting::Could not record the collector exit\n"); }
  }
  return 1;
}

if (import.meta.main) process.exitCode = await runCouncilIntegrityVeto(process.cwd(), process.env);
