/** Admit a model only from this invocation's controls, never from a fresh Work-side lookup. */
import { isDeepStrictEqual } from "node:util";
import {
  DIGEST_MODEL_OBSERVATION_SELECTION_VERSION, type DigestSelectionEvidence,
} from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { LlamaRuntimeReleaseSchema, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";

export function requireObservedDigestPlan(plan: DigestSelectionEvidence) {
  if (plan.version !== DIGEST_MODEL_OBSERVATION_SELECTION_VERSION) {
    throw new Error("This Digest Plan predates model observation. Run Digest Plan again before launching new Work.");
  }
  return plan;
}

export function admitDigestServing(env: NodeJS.ProcessEnv, plan?: DigestSelectionEvidence) {
  if (plan !== undefined) requireObservedDigestPlan(plan);
  const observation = ModelObservationSchema.parse(JSON.parse(env.LLAMA_MODEL_OBSERVATION ?? "null"));
  const release = LlamaRuntimeReleaseSchema.parse(JSON.parse(env.LLAMA_CPP_RELEASE ?? "null"));
  if (release.sha256 === null) throw new Error("Digest serving needs the selected CPU archive digest");
  if (plan !== undefined) verifyDigestServingPlan(plan, { model_observation: observation, llama_cpp_release: release });
  return { observation, release };
}

export function verifyDigestServingPlan(plan: DigestSelectionEvidence, binding: {
  model_observation: unknown;
  llama_cpp_release: unknown;
}) {
  const { controls } = requireObservedDigestPlan(plan);
  if (!isDeepStrictEqual(binding.model_observation, controls.model_observation)
    || !isDeepStrictEqual(binding.llama_cpp_release, controls.llama_cpp_release)) {
    throw new Error("The Digest Work launch differs from the exact observed Plan");
  }
}
