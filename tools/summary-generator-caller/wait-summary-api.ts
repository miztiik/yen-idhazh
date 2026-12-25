/** How does the workflow wait for its owned generator's configuration health without duplicating URLs? */
import { setTimeout as wait } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import {
  SUMMARY_GENERATOR_HEALTH_PATH, summaryGeneratorUrl,
} from "../../services/summary-generator/src/api/api-paths.js";
import { readGeneratorConfig } from "../../services/summary-generator/src/config/load-generator-config.js";
import { SummaryHealthSchema } from "../../services/summary-generator/src/schemas/summary-result.schema.js";
import {
  cancelResponseBody, readBoundedText, sendHttpRequest, type SendHttpRequest,
} from "../../services/summary-generator/src/api/read-http-body.js";
import { loadAnalysisConfig } from "./load-analysis-config.js";

export async function waitSummaryApi(
  configRoot?: string, cancellation?: AbortSignal,
  send: SendHttpRequest = sendHttpRequest,
): Promise<void> {
  const generator = readGeneratorConfig(configRoot);
  const config = loadAnalysisConfig(configRoot);
  const endsAt = performance.now() + config.api_startup_timeout_ms;
  while (performance.now() < endsAt) {
    cancellation?.throwIfAborted();
    const deadline = AbortSignal.timeout(Math.max(1, Math.min(
      config.body_read_timeout_ms, Math.ceil(endsAt - performance.now()),
    )));
    const signal = cancellation === undefined ? deadline : AbortSignal.any([cancellation, deadline]);
    try {
      const response = await send(new Request(summaryGeneratorUrl(generator, SUMMARY_GENERATOR_HEALTH_PATH), {
        redirect: "error", signal,
      }));
      if (!response.ok || response.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "application/json") {
        await cancelResponseBody(response.body, signal);
        throw new Error("The generator is not ready.");
      }
      SummaryHealthSchema.parse(JSON.parse(await readBoundedText(
        response.body, config.max_native_response_bytes, signal,
      )));
      return;
    } catch {
      if (performance.now() >= endsAt) break;
    }
    await wait(Math.min(config.api_poll_interval_ms, Math.max(0, endsAt - performance.now())), undefined,
      { signal: cancellation });
  }
  throw new Error("Summary generator configuration health did not become available.");
}
