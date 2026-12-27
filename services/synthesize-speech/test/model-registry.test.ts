/** Does the service refuse a model registry it could not serve? */
import { expect, test } from "bun:test";
import { ModelRegistrySchema } from "../src/declare-model-registry";
import { loadSpeechConfig } from "../src/load-speech-config";

test("the committed settings and registry load, and a default voice the model lacks is refused", async () => {
  const { registry } = await loadSpeechConfig();
  const [id, model] = Object.entries(registry.models)[0]!;
  const broken = { ...registry, models: { [id]: { ...model, default_voices: ["nobody"] } } };
  expect(ModelRegistrySchema.safeParse(broken).success).toBe(false);
});
