/** Which settings shape asking the digest, and which values does each one accept? */
import { z } from "zod";

export const CHAT_CONFIG_VERSION = "2026-12-26";
export const CHAT_CONFIG_CHANGELOG = [{
  version: "2026-12-26",
  change: "Add the browser block: the date window, stories per answer, rank fusion, headline words and word lists.",
  why: "Code chooses the stories an answer about the digest reads.",
}] as const;

const Positive = z.int().positive();
// Questions are lower-cased and lose apostrophes and accents before matching, so another spelling never matches.
const Words = z.array(z.string().regex(/^[a-z0-9]+$/)).min(1);
const Phrases = z.array(z.string().regex(/^[a-z0-9]+(?: [a-z0-9]+)*$/)).min(1);

export const BrowserChatSettingsSchema = z.strictObject({
  window_days: Positive.describe("Days searched when a question names no date, ending today (UTC)."),
  max_window_days: Positive.describe("How many days back from today (UTC) a question's date words can reach."),
  stories_per_answer: z.strictObject({ desktop: Positive, phone: Positive }),
  story_chars_max: Positive.describe("Characters of one story a model reads."),
  fusion_k: Positive.describe("Added to a rank before two rankings are fused; larger values flatten the ranks."),
  headline_words: z.enum(["fill", "fuse"]).describe(
    "fill: headline word matches only fill slots the meaning ranking leaves empty. fuse: both rankings are fused."),
  stop_words: Words.describe("Words that carry no topic."),
  overview_words: Phrases.describe("Phrases that ask for the day's leading stories, whatever else is said."),
  follow_up_words: Phrases.describe("Phrases that point back to the previous answer."),
  bare_follow_up_words: Words.describe("Words that point back to it when a question names no topic and no date."),
  count_phrases: Phrases.describe("Phrases that ask how many stories; the topic may sit inside them."),
}).refine(settings => settings.window_days <= settings.max_window_days, "window_days cannot exceed max_window_days");
export type BrowserChatSettings = z.infer<typeof BrowserChatSettingsSchema>;

export const ChatConfigSchema = z.strictObject({
  version: z.literal(CHAT_CONFIG_VERSION),
  browser: BrowserChatSettingsSchema,
});
export type ChatConfig = z.infer<typeof ChatConfigSchema>;
