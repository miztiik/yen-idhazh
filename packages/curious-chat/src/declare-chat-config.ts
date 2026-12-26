/** Which settings shape asking the digest, and which values does each one accept? */
import { z } from "zod";

export const CHAT_CONFIG_VERSION = "2026-12-26";
export const CHAT_CONFIG_CHANGELOG = [{
  version: "2026-12-26",
  change: "Add the browser block (date window, stories per answer on a desktop, a phone and a CPU, rank fusion, "
    + "headline words, word lists, the model ladder, download hosts, page switches, the answer and memory prompts, "
    + "the token budget and the sentence-check floors) and the evaluation block (the desktop first-word limit, the "
    + "judge preset and the share limits).",
  why: "Code chooses the stories an answer reads and checks what the model wrote from them, the reader's machine "
    + "chooses the model, and every model is scored against the same limits.",
}, {
  version: "2026-12-26",
  change: "Add the suggested questions the chat page offers before the first one.",
  why: "An empty page with only a box gives a reader nothing to start from.",
}, {
  version: "2026-12-26",
  change: "Replace start_step_on_phones with on_phones on each ladder step.",
  why: "Whether a phone can hold a model is a property of the model, not of its place in the ladder.",
}, {
  version: "2026-12-26",
  change: "Add each ladder step's name, the model's name as readers see it.",
  why: "A step id such as gemma-3-1b-gpu means nothing to a reader.",
}] as const;

const Positive = z.int().positive();
const Share = z.number().min(0).max(1);
// Questions are lower-cased and lose apostrophes and accents before matching, so another spelling never matches.
const Words = z.array(z.string().regex(/^[a-z0-9]+$/)).min(1);
const Phrases = z.array(z.string().regex(/^[a-z0-9]+(?: [a-z0-9]+)*$/)).min(1);
// An origin only, so the same value names a fetch host and a connect-src source.
const Origin = z.string().regex(/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/);
const StepId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const Prompt = z.string().min(1);

export const LadderStepSchema = z.strictObject({
  id: StepId.describe("Names the step in exports and load marks."),
  name: z.string().min(1).max(24).describe("The model's name as readers see it."),
  repo: z.string().regex(/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/).describe("The model repository on the model host."),
  device: z.enum(["webgpu", "wasm"]),
  dtype: z.enum(["fp32", "fp16", "q8", "int8", "uint8", "q4", "bnb4", "q4f16", "q2", "q2f16"])
    .describe("The weight format, which names the files read."),
  external_data: z.boolean().describe("Whether the weights sit in .onnx_data files beside each graph."),
  needs_shader_f16: z.boolean(),
  on_phones: z.boolean().describe("Whether a phone or tablet is offered this step."),
  gpu_block_bytes: z.int().nonnegative()
    .describe("The largest buffer the model binds at once; a GPU that binds less skips the step."),
  download_mb: Positive.describe("Model files a first load downloads, in decimal megabytes."),
  licence_url: z.url({ protocol: /^https$/ }),
}).refine(step => step.device === "webgpu" || (!step.needs_shader_f16 && step.gpu_block_bytes === 0),
  "a step on the CPU cannot ask anything of a GPU");
export type LadderStep = z.infer<typeof LadderStepSchema>;

export const BrowserChatSettingsSchema = z.strictObject({
  enabled: z.boolean().describe("Whether the site publishes the chat page and links it."),
  suggestions: z.array(z.strictObject({
    text: z.string().min(1),
    icon: z.string().regex(/^[a-z]+(?:-[a-z]+)*$/).describe("The id of an icon the site ships."),
  })).max(4).describe("Questions the chat page offers before the first one."),
  window_days: Positive.describe("Days searched when a question names no date, ending today (UTC)."),
  max_window_days: Positive.describe("How many days back from today (UTC) a question's date words can reach."),
  stories_per_answer: z.strictObject({ desktop: Positive, phone: Positive, cpu: Positive })
    .describe("Stories one answer reads on a desktop GPU, a phone GPU and a CPU."),
  story_chars_max: Positive.describe("Characters of one story a model reads."),
  ladder: z.array(LadderStepSchema).min(1).describe("Model steps, tried in order until one loads."),
  model_host: Origin.describe("Where model files are downloaded from."),
  model_cdn_origins: z.array(Origin).describe("Origins the model host redirects large files to, for connect-src."),
  fusion_k: Positive.describe("Added to a rank before two rankings are fused; larger values flatten the ranks."),
  headline_words: z.enum(["fill", "fuse"]).describe(
    "fill: headline word matches only fill slots the meaning ranking leaves empty. fuse: both rankings are fused."),
  stop_words: Words.describe("Words that carry no topic."),
  overview_words: Phrases.describe("Phrases that ask for the day's leading stories, whatever else is said."),
  follow_up_words: Phrases.describe("Phrases that point back to the previous answer."),
  bare_follow_up_words: Words.describe("Words that point back to it when a question names no topic and no date."),
  count_phrases: Phrases.describe("Phrases that ask how many stories; the topic may sit inside them."),
  context_tokens: Positive.describe("Tokens one prompt and its answer may use; the prompt is cut to fit."),
  output_tokens: z.strictObject({ answer: Positive, memory: Positive })
    .describe("The most tokens a cited answer, and an answer from the model's memory, may write."),
  prompts: z.strictObject({
    answer_system: Prompt.describe("The instructions of a cited answer; {not_covered} is replaced by not_covered_reply."),
    answer_instruction: Prompt.describe("Follows a question about the stories."),
    overview_instruction: Prompt.describe("Follows a question that asks for the leading stories."),
    memory_system: Prompt.describe("The instructions of an answer from the model's memory, which sees no story."),
  }),
  not_covered_reply: Prompt.describe("What the model writes, and the page says, when the stories do not answer."),
  support_floor: Share.describe("A sentence less similar than this to every story it cites is flagged. A sentence "
    + "with no citation takes its closest story only when at least this similar to it."),
  citation_move_margin: Share.describe(
    "A story this much more similar to a sentence than any it cites takes the citation."),
}).refine(settings => settings.window_days <= settings.max_window_days, "window_days cannot exceed max_window_days")
  .refine(settings => new Set(settings.ladder.map(step => step.id)).size === settings.ladder.length,
    "two ladder steps cannot share an id")
  .refine(settings => settings.ladder.every(step => settings.ladder.every(other =>
    other.repo !== step.repo || other.name === step.name)), "builds of one model share its name")
  .refine(settings => settings.ladder.some(step => step.on_phones), "a phone must be offered a ladder step")
  .refine(settings => settings.output_tokens.answer < settings.context_tokens
    && settings.output_tokens.memory < settings.context_tokens, "an answer must leave room for its prompt");
export type BrowserChatSettings = z.infer<typeof BrowserChatSettingsSchema>;

export const ChatEvaluationSettingsSchema = z.strictObject({
  desktop_first_word_ms_max: Positive.describe("The longest a desktop may wait for the first word after warm-up."),
  judge_preset: z.string().regex(/^models\/[A-Za-z0-9][A-Za-z0-9._-]*\.json$/)
    .describe("The config/models preset that judges relevance, from a model family the ladder does not use."),
  cited_share_min: Share.describe("Sentences of answered questions that the model should cite itself."),
  answered_share_min: Share.describe("Answerable questions that should get an answer."),
  refusal_share_min: Share.describe("Unanswerable questions that should be refused."),
  faithful_score_min: Share.describe("The faithfulness score an answer needs to count as faithful."),
  faithful_share_min: Share.describe("Answers that should count as faithful."),
});
export type ChatEvaluationSettings = z.infer<typeof ChatEvaluationSettingsSchema>;

export const ChatConfigSchema = z.strictObject({
  version: z.literal(CHAT_CONFIG_VERSION),
  browser: BrowserChatSettingsSchema,
  evaluation: ChatEvaluationSettingsSchema,
});
export type ChatConfig = z.infer<typeof ChatConfigSchema>;
