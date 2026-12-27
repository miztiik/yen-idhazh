/** Which listener serves the speech API on this runner? */
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { createSpeechApp } from "./create-speech-app";
import { loadSpeechConfig } from "./load-speech-config";
import type { SpeechConfig } from "./load-speech-config";

export function serveSpeechApi(config: SpeechConfig) {
  const { hostname, port, idle_timeout_seconds } = config.settings;
  return serveApiApp(
    { hostname, port, idle_timeout_seconds },
    createApiApp({ name: "synthesize-speech", create: () => createSpeechApp(config) }),
  );
}

if (import.meta.main) {
  const server = await serveSpeechApi(await loadSpeechConfig());
  writeEventLine({ listening: `http://${server.hostname}:${server.port}/` });
  const stop = () => void server.stop(true);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
