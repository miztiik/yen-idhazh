/** Validate the archive selection handed down by the Council draw job. */
import { LlamaRuntimeReleaseSchema } from "@idhazh/common-contracts/schemas/llama-serving";

export function readCouncilRuntimeRelease(env: NodeJS.ProcessEnv) {
  if (!env.LLAMA_CPP_RELEASE) throw new Error("Council needs the draw's runtime release selection");
  const release = LlamaRuntimeReleaseSchema.parse(JSON.parse(env.LLAMA_CPP_RELEASE));
  if (env.LLAMA_CPP_BUILD !== release.build) throw new Error("Council draw build differs from its selected release");
  return release;
}
