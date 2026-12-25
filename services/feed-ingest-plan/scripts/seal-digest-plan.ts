/** Seal the native planner's exact selection and resolved Work controls for one independent dispatch. */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readSealedDigestSelection } from "@idhazh/common-contracts/read-sealed-digest-selection";
import {
  DIGEST_MODEL_OBSERVATION_SELECTION_VERSION, ObservedDigestSelectionEvidenceSchema, SELECTION_EVIDENCE_FILE,
} from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { z } from "zod";
import { DEFAULT_PLANNER_PRODUCER } from "../src/resolve-run-context";
import { RelativePathSchema } from "../src/config/service-settings";
import { writeGitHubOutputs } from "./feed-ingest-plan-outputs";

export function sealDigestPlan(input: Omit<z.infer<typeof ObservedDigestSelectionEvidenceSchema>, "version" | "selection_sha256"> & {
  bytes: Uint8Array;
}) {
  const { bytes, ...evidence } = input;
  const seal = ObservedDigestSelectionEvidenceSchema.parse({
    ...evidence,
    version: DIGEST_MODEL_OBSERVATION_SELECTION_VERSION,
    selection_sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  readSealedDigestSelection(bytes, seal);
  return seal;
}

if (import.meta.main) {
  const env = process.env;
  const job = z.literal("plan-feed-ingestion").parse(env.GITHUB_JOB);
  const path = RelativePathSchema.parse(env.PLAN_SELECTION_PATH);
  const seal = sealDigestPlan({
    bytes: await readFile(path),
    date: z.iso.date().parse(env.PLAN_DATE),
    writer: {
      run_id: `${env.PLAN_DATE}-${env.GITHUB_RUN_ID}`, attempt: Number(env.GITHUB_RUN_ATTEMPT),
      git_sha: z.string().parse(env.GITHUB_SHA), pipeline_name: "digest", shard: 0,
      job, task_name: job, producer: DEFAULT_PLANNER_PRODUCER,
    },
    trace: JSON.parse(z.string().parse(env.PLAN_TRACE)),
    dispatch_count: Number(env.PLAN_DISPATCH_COUNT),
    controls: {
      shard_timeout_minutes: Number(env.PLAN_SHARD_TIMEOUT),
      faithfulness: z.enum(["true", "false"]).parse(env.PLAN_FAITHFULNESS) === "true",
      llama_cpp_release: JSON.parse(z.string().parse(env.PLAN_LLAMA_CPP_RELEASE)),
      model_observation: JSON.parse(z.string().parse(env.PLAN_MODEL_OBSERVATION)),
    },
  });
  const destination = join(dirname(path), SELECTION_EVIDENCE_FILE);
  await writeFile(destination, JSON.stringify(seal), { flag: "wx", mode: 0o600 });
  await writeGitHubOutputs(z.string().min(1).parse(env.GITHUB_OUTPUT), {
    selection_evidence: destination.replaceAll("\\", "/"),
    artifact_name: `digest-plan-${env.GITHUB_RUN_ID}-${seal.writer.attempt}`,
  });
}
