/** Does the speech API refuse what it cannot speak before it downloads anything? */
import { expect, test } from "bun:test";
import { createSpeechApp } from "../src/create-speech-app";
import { SYNTHESIZE_PATH } from "../src/declare-speech-contracts";
import { loadSpeechConfig } from "../src/load-speech-config";

const config = await loadSpeechConfig();
const app = createSpeechApp(config);

async function refusal(body: unknown) {
  const response = await app.fetch(new Request(`http://127.0.0.1${SYNTHESIZE_PATH}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }));
  return [response.status, ((await response.json()) as { code: string }).code];
}

test("an unknown model and over-long text are refused", async () => {
  expect(await refusal({ model: "no-such-model", voice: "maeve", text: "Hello." })).toEqual([422, "UNKNOWN_MODEL"]);
  const long = "a ".repeat(config.settings.max_text_chars);
  expect(await refusal({ model: "mesm-tts", voice: "maeve", text: long })).toEqual([422, "INVALID_REQUEST"]);
});
