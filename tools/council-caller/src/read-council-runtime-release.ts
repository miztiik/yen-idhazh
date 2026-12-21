/** Validate the archive selection handed down by the Council draw job. */
import { z } from "zod";
import { Sha256Schema } from "@idhazh/common-contracts";

export const RuntimeRelease = z.object({
  build: z.string().regex(/^b\d+$/),
  asset: z.string().regex(/^llama-b\d+-bin-ubuntu-x64\.tar\.gz$/),
  sha256: Sha256Schema.nullable(),
}).strict().refine(value => value.asset === `llama-${value.build}-bin-ubuntu-x64.tar.gz`, {
  message: "Runtime archive differs from its selected build",
});

export function readCouncilRuntimeRelease(env: NodeJS.ProcessEnv) {
  if (!env.LLAMA_CPP_RELEASE) throw new Error("Council needs the draw's runtime release selection");
  const release = RuntimeRelease.parse(JSON.parse(env.LLAMA_CPP_RELEASE));
  if (env.LLAMA_CPP_BUILD !== release.build) throw new Error("Council draw build differs from its selected release");
  return release;
}
