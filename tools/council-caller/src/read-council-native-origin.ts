/** Read the Council model listener from the committed app configuration. */
import { join } from "node:path";
import { parseNativeModelOrigin } from "@idhazh/llama-serving/read-native-model";
import { z } from "zod";
import { readCouncilJson } from "./council-invocation";

const AppOrigin = z.object({ model_server: z.object({ base_url: z.string() }) });

export async function readCouncilNativeOrigin(root: string) {
  const { model_server: { base_url } } = AppOrigin.parse(await readCouncilJson(join(root, "config"), "idhazh.json"));
  const origin = parseNativeModelOrigin(base_url);
  if (origin === undefined) throw new Error("Council model_server.base_url must name an explicit loopback HTTP port");
  return origin;
}
