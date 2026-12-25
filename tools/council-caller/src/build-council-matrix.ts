/** Give jobs only to accepted ready receipts, without expanding any selected judge's work. */
import { CouncilMatrixCellSchema } from "@idhazh/common-contracts";
import type { CouncilSelection } from "@idhazh/common-contracts";
import { COUNCIL_DIRECTORY } from "@idhazh/serve-pipeline-apis/council-files";
import { readPreparation } from "./council-preparation-files";
import { selectedDates } from "./council-invocation";
import { loadSelectedTenants } from "./prepare-council-work";
import type { CouncilEvents } from "./write-council-events";

const PLATFORM_JOB_CEILING = 20;

export async function buildCouncilMatrix(input: {
  root: string; configRoot: string; selection: CouncilSelection; emit: CouncilEvents;
}) {
  const { root, configRoot, selection, emit } = input;
  const { roster, hosts, venuePaths } = await loadSelectedTenants(root, configRoot, selection, true);
  for (const name of roster.judge_names) {
    const { lifecycle_status: status, runs_model } = roster.declaration(name);
    await emit({ event: "judge-declared", judge_id: name, status, runs_model });
  }
  const matrix = [];
  const paths = [...venuePaths];
  const { run_id, attempt, git_sha } = selection;
  for (const [index, judge] of selection.judges.entries()) {
    const trial = judge.status === "paused";
    if (!trial) paths.push(...hosts[index]!.paths);
    for (const date of judge.dates) {
      const { tenant, shards } = judge;
      const prepared = await readPreparation(root, COUNCIL_DIRECTORY, {
        run_id, attempt, git_sha, date, judge_id: tenant, shard: 0, shards,
      }, trial);
      if (prepared?.receipt.state !== "ready") continue;
      if (judge.model !== null && (!("model_observation" in judge.model) || judge.model.model_observation === null)) continue;
      for (let shard = 0; shard < shards; shard++) {
        matrix.push(CouncilMatrixCellSchema.parse({ tenant, date, shard, shards, runs_model: judge.model !== null }));
      }
    }
  }
  const dates = selectedDates(selection);
  await emit({ event: "night-planned", dates, judges: new Set(matrix.map(cell => cell.tenant)).size, units: matrix.length });
  return {
    matrix: JSON.stringify(matrix),
    max_parallel: String(Math.max(1, Math.min(matrix.length, PLATFORM_JOB_CEILING))),
    dates: JSON.stringify(dates),
    committed_paths: [...new Set(paths)].join(" "),
  };
}
