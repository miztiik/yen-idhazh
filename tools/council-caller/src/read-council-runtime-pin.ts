/** Read the committed archive pin before the Council installs a runtime. */
import { z } from "zod";
import { Sha256Schema } from "@idhazh/common-contracts";
import { readCouncilJson } from "./council-invocation";

const RuntimePin = z.object({
  build: z.string().regex(/^b\d+$/),
  asset: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  sha256: Sha256Schema,
});

export async function readCouncilRuntimePin(configRoot: string) {
  return RuntimePin.parse(await readCouncilJson(configRoot, "llama-cpp-pin.json"));
}
