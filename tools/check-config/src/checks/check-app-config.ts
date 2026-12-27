/** Does config/idhazh.json declare every pipeline knob, and agree with the files it points at? */
import { AppConfigSchema, type AppConfig } from "@idhazh/common-contracts/config-files/app-config";
import { readServerAddress } from "@idhazh/common-contracts/config-files/server-address";
import { LlamaModelPresetSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { wordsAtTokenCap } from "@idhazh/common-contracts/words-at-token-cap";
import { z } from "zod";
import { type ConfigCheck, hold, requireThat } from "../declare-config-check";
import { contextTokens, replyTokens } from "./check-model-presets";

// A least-squares fit of input tokens against source words over 4,117 published items, 2026-09-09.
const PROMPT_OVERHEAD_TOKENS = 997;
// The most tokens a word any published item reached: (7,093 - 997) / 3,846 source words, 2026-09-09.
const WORST_TOKENS_A_WORD = 1.585;

const Listener = z.object({ listener: z.object({ host: z.string(), port: z.int() }) });

export const appConfigCheck: ConfigCheck = {
  name: "app config",
  files: () => ["idhazh.json"],
  async run(tree) {
    const file = "idhazh.json";
    const app: AppConfig = await hold(tree, file, AppConfigSchema);
    const preset = (await hold(tree, app.models_file, LlamaModelPresetSchema)).summarizer;
    requireThat(app.summarizer_reasoning?.mode !== "on" || preset.thinking_close !== null, file,
      `summarizer_reasoning is on, and ${app.models_file} declares no thinking_close`);
    // Text expands past its word count, so the worst article is costed at the measured worst ratio.
    const words = wordsAtTokenCap(app.extract.truncation_cap_tokens);
    const worst = PROMPT_OVERHEAD_TOKENS + Math.trunc(words * WORST_TOKENS_A_WORD)
      + replyTokens(app.models_file, preset.sampling);
    const window = contextTokens(app.models_file, preset.server);
    requireThat(worst <= window, file,
      `extract.truncation_cap_tokens lets through ${worst} tokens with the reply, and ${app.models_file} holds ${window}`);
    for (const prompt of Object.values(app.prompt_files)) await tree.text(prompt);
    const { listener } = await hold(tree, "text-analysis/settings.json", Listener);
    const analysis = readServerAddress(app.text_analysis.base_url)!;
    requireThat(analysis.host === listener.host && analysis.port === listener.port, file,
      "text_analysis.base_url is not the address text-analysis/settings.json listens on");
    requireThat(app.retention.site_budget_mb < app.retention.pages_hard_cap_mb, file,
      "retention.site_budget_mb must sit below pages_hard_cap_mb, or the alarm never warns");
  },
};
