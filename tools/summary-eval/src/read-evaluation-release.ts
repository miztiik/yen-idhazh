/** Resolve the standalone evaluation's one selected native runtime release. */
import { LlamaRuntimeReleaseSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { describeRuntimeRelease } from "../../select-runtime-release/src/describe-runtime-release";

export async function readSelectedRuntimeRelease(env: Readonly<Record<string, string | undefined>>) {
  const carried = env.LLAMA_CPP_RELEASE;
  if (carried !== undefined) return LlamaRuntimeReleaseSchema.parse(JSON.parse(carried));
  const output = await describeRuntimeRelease(env);
  const line = output.split(/\r?\n/u).find(value => value.startsWith("llama_cpp_release="));
  if (line === undefined) throw new Error("Runtime selection did not publish its release evidence");
  return LlamaRuntimeReleaseSchema.parse(JSON.parse(line.slice(line.indexOf("=") + 1)));
}
