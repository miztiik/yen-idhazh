/** Which listener serves the labelling API on this machine? */
import { join } from "node:path";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { createLabelApp } from "./create-label-app";
import { LABEL_SETTINGS_PATH, LabelSettingsSchema } from "./declare-label-settings";
import type { LabelSettings } from "./declare-label-settings";
import { readJson } from "./read-reference-files";
import { CHECKOUT_ROOT } from "./run-from-command-line";

export function serveLabelApi(settings: LabelSettings, root: string) {
  const { hostname, port, idle_timeout_seconds } = settings;
  return serveApiApp(
    { hostname, port, idle_timeout_seconds },
    createApiApp({ name: "label-items", create: () => createLabelApp({ root, settings }) }),
  );
}

if (import.meta.main) {
  const settings = LabelSettingsSchema.parse(await readJson(join(CHECKOUT_ROOT, LABEL_SETTINGS_PATH)));
  const server = await serveLabelApi(settings, CHECKOUT_ROOT);
  writeEventLine({ listening: `http://${server.hostname}:${server.port}/` });
  const stop = () => void server.stop(true);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
