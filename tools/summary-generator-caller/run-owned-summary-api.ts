/** Keep the Summary Generator HTTP listener and its request inside one serving-owned command. */
import { appendFileSync, writeFileSync } from "node:fs";
import { recordEventLine } from "../../services/serve-pipeline-apis/src/record-event-line.js";
import { startSummaryApi } from "../../services/summary-generator/src/start-api-server.js";
import { SUMMARY_GENERATOR_TESTS_EVENT_SOURCE } from "./declare-event-source.js";
import { runSummaryApi } from "./run-summary-api.js";
import { waitSummaryApi } from "./wait-summary-api.js";

const listenerLog = "services/summary-generator/backend_ts_server_log.log";

async function run(signal: AbortSignal) {
  writeFileSync(listenerLog, "", "utf8");
  const listener = await startSummaryApi({
    signal,
    writeEvent: event => {
      const line = JSON.stringify(event);
      appendFileSync(listenerLog, `${line}\n`, "utf8");
      console.error(recordEventLine(event, line));
    },
  });
  try {
    await waitSummaryApi(undefined, signal);
    const { data: { result: { success, prompt_source, prompt_sha256, usage } } } = await runSummaryApi({ signal });
    process.stdout.write(`${JSON.stringify({ success, prompt_source, prompt_sha256, usage })}\n`);
  } finally {
    await listener.stop(true);
  }
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const cancel = () => cancellation.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    await run(cancellation.signal);
  } catch {
    console.error(JSON.stringify({ code: "SUMMARY_API_FAILED", source: SUMMARY_GENERATOR_TESTS_EVENT_SOURCE }));
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}
