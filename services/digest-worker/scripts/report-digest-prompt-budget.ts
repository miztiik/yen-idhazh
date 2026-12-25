/** Count the article-free Digest requests using the verified model's renderer and tokenizer. */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { createBoundServingClient, SERVING_BINDING_ENV } from "@idhazh/llama-serving/binding";
import { readServingConfigFile } from "@idhazh/llama-serving/settings";
import { z } from "zod";
import { renderDigestPrompt } from "../src/count-digest-prompt-tokens";
import {
  buildDigestStaticRequestDefinitions, buildDigestSummaryRequest, createDigestModelExchange,
} from "../src/digest-model-exchange";
import { requireDigestReadiness } from "../src/read-digest-serving-model";
import { reportDigestWorkBudget } from "../src/report-digest-work-budget";

const ArticleAllowance = z.object({ extract: z.object({ truncation_cap_tokens: z.int().positive() }) });

async function main(root: string, args: string[], signal: AbortSignal) {
  const { values } = parseArgs({ args, options: {
    "config-root": { type: "string", default: "config" },
  } });
  const configRoot = resolve(root, values["config-root"]);
  const serving = createBoundServingClient({ root, signal });
  const exchange = await createDigestModelExchange(root, serving, configRoot);
  const ready = requireDigestReadiness(exchange.runtime, await serving.client.readiness());
  const { json } = await readServingConfigFile(configRoot, "idhazh.json");
  const app = ArticleAllowance.parse(json);
  const summary = buildDigestSummaryRequest({ exchange, article: { title: null, text: "" } });
  const visual = buildDigestStaticRequestDefinitions(exchange).promptVariants[1];
  const prompts = [];
  for (const messages of visual === undefined ? [summary.messages] : [summary.messages, visual]) {
    prompts.push(await renderDigestPrompt({
      client: serving.client, messages, chatTemplateKwargs: summary.chat_template_kwargs,
      addGenerationPrompt: true, signal,
    }));
  }
  await reportDigestWorkBudget({
    exchange, prompts, windowTokens: ready.context_tokens,
    articleTokens: app.extract.truncation_cap_tokens, signal,
  });
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await main(process.cwd(), process.argv.slice(2), cancellation.signal);
  } catch {
    writeEventLine({
      event: "digest_prompt_budget_unavailable",
      reason: process.env[SERVING_BINDING_ENV] === undefined
        ? "Run inside the job-local llama serving task."
        : "Check the selected configuration and serving events.",
    });
    process.exitCode = 1;
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
