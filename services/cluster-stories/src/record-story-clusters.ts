/** How does one leased cluster operation persist a verified story-clusters Parquet receipt? */
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  DigestDayObservationInputSchema,
  recordStoryClustersObservation,
  StoryClustersLedgerError,
} from "@idhazh/ledger-file-writer";
import type { DigestDayObservationInput } from "@idhazh/ledger-file-writer";
import { ClusterInputError } from "./cluster-errors";
import { RecordStoryClustersResult } from "./declare-cluster-contracts";
import type {
  RecipeIdentity,
  RecordStoryClustersRequest,
  RecordStoryClustersResult as RecordStoryClustersResultPayload,
} from "./declare-cluster-contracts";
import { ASSEMBLE_STORY_DAY_VERSION } from "./declare-cluster-paths";

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function resolveConfinedStateDir(
  root: string,
  stateDirRelPath: string,
): Promise<{ realRoot: string; stateDir: string }> {
  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch (error) {
    throw new ClusterInputError("Repository root is unavailable", { cause: error });
  }
  const segments = stateDirRelPath.split("/");
  const isRootState = segments.length === 1 && segments[0] === "state";
  const isVarState = segments.length >= 3 && segments[0] === "backend" && segments[1] === "var";
  if (!isRootState && !isVarState) {
    throw new ClusterInputError("state_dir must be state or reside inside backend/var");
  }

  let current = realRoot;
  let missingTail = false;
  for (const [index, segment] of segments.entries()) {
    if (!segment || segment === "." || segment === ".." || segment.includes("\\")) {
      throw new ClusterInputError("state_dir contains an unsafe segment");
    }
    current = join(current, segment);
    if (missingTail) continue;
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new ClusterInputError("state_dir must be a regular directory with no symlinks");
      }
    } catch (error) {
      if (error instanceof ClusterInputError) throw error;
      if (isMissing(error)) {
        if (isVarState && index < 2) {
          throw new ClusterInputError("Repository var directory is unavailable", { cause: error });
        }
        missingTail = true;
        continue;
      }
      throw new ClusterInputError("state_dir cannot be inspected", { cause: error });
    }
  }

  const rel = relative(realRoot, current);
  if (!rel || isAbsolute(rel) || rel.split(sep).includes("..")) {
    throw new ClusterInputError("state_dir escaped repository root");
  }
  return { realRoot, stateDir: current };
}

export async function recordStoryClusters(input: {
  root: string;
  configDir?: string;
  request: RecordStoryClustersRequest;
  identity: RecipeIdentity;
}): Promise<RecordStoryClustersResultPayload> {
  const { request, identity } = input;
  if (request.recipe_sha256 !== identity.recipe_sha256) {
    throw new ClusterInputError("record-story-clusters recipe_sha256 differs from pinned recipe");
  }
  const { realRoot, stateDir } = await resolveConfinedStateDir(input.root, request.state_dir);
  const configDir = input.configDir ?? join(realRoot, "config");

  let day: DigestDayObservationInput;
  try {
    day = DigestDayObservationInputSchema.parse(JSON.parse(request.digest_json));
  } catch (error) {
    throw new ClusterInputError("cluster candidate does not describe a valid digest JSON", {
      cause: error,
    });
  }

  try {
    const outcome = await recordStoryClustersObservation({
      stateDir,
      configDir,
      day,
      digestJson: request.digest_json,
      candidate: request.candidate,
      previous: request.previous,
      recipeSha256: request.recipe_sha256,
      identity: request.identity,
      maxLifecycleEntries: request.max_lifecycle_entries,
      completedItemIds: request.completed_item_ids,
      rollup: request.rollup,
      ...(request.observed_at_utc === undefined ? {} : { observedAtUtc: request.observed_at_utc }),
      reuseDraft: request.reuse_draft,
    });
    if (outcome.status === "unchanged" || outcome.status === "skipped" || outcome.path === null) {
      return RecordStoryClustersResult.parse({
        version: ASSEMBLE_STORY_DAY_VERSION,
        status: outcome.status,
        state_rel_path: null,
        sha256: null,
      });
    }
    const relPath = relative(stateDir, outcome.path).replaceAll("\\", "/");
    return RecordStoryClustersResult.parse({
      version: ASSEMBLE_STORY_DAY_VERSION,
      status: outcome.status,
      state_rel_path: relPath,
      sha256: outcome.sha256,
    });
  } catch (error) {
    if (error instanceof StoryClustersLedgerError) {
      throw new ClusterInputError(error.message, { cause: error });
    }
    throw error;
  }
}
