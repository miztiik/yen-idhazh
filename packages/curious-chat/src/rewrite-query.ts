/** What is the model asked about a question, and may its restatement of it be used? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text/fence-untrusted-text";
import { sanitizeText } from "@idhazh/common-contracts/source-text/sanitize-text";
import { topicWords } from "./classify-question";
import type { BrowserChatSettings } from "./declare-chat-config";
import type { ChatMessage } from "./load-chat-model";
import { splitWords, stemWord } from "./split-words";

export interface EarlierQuestion {
  question: string;
  /** The title of the first story its answer cited. */
  title: string | null;
}

const oneLine = (text: string) => sanitizeText(text).replace(/\s+/gu, " ").trim();
const stemsOf = (text: string) => splitWords(text).map(word => stemWord(word.text));
/** A question typed all in capitals reads to a small model as names and acronyms, so it reads it lower-cased. */
export const spoken = (question: string) => (/\p{Ll}/u.test(question) ? question : question.toLowerCase());

/**
 * Whether a follow-up's line names the earlier subject: two of its topic words, or all of fewer. A line
 * without it wanders to whatever shares a common name.
 */
export function namesSubject(line: string, context: string, settings: BrowserChatSettings): boolean {
  const subject = new Set(topicWords(context, settings).map(word => stemWord(word.text)));
  const named = new Set(stemsOf(line).filter(stem => subject.has(stem)));
  return named.size >= Math.min(2, subject.size);
}

/** Asks for the intent, type, restated question and searches; a follow-up also reads what it points back to. */
export function buildIntentMessages(
  question: string, earlier: EarlierQuestion | null, settings: BrowserChatSettings,
): ChatMessage[] {
  const { intent } = settings;
  const turn = (asked: string, before: EarlierQuestion | null) => before === null
    ? `Question: ${oneLine(asked)}`
    : `Earlier question: ${oneLine(before.question)}\nStory title: ${untrustedBlock(oneLine(before.title ?? ""))}\n`
      + `Last question: ${oneLine(asked)}`;
  const examples = [
    ...intent.examples.map(({ question: asked, reply }) => ({ asked, before: null, reply })),
    ...intent.follow_up_examples.map(({ question: asked, earlier: before, title, reply }) =>
      ({ asked, before: { question: before, title }, reply })),
  ];
  return [
    { role: "system", content: intent.system },
    ...examples.flatMap((example): ChatMessage[] => [
      { role: "user", content: turn(example.asked, example.before) },
      { role: "assistant", content: example.reply },
    ]),
    { role: "user", content: turn(spoken(question), earlier && { ...earlier, question: spoken(earlier.question) }) },
  ];
}

const LABEL = /^\s*(?:search query|query|rewritten question|question)\s*:\s*/iu;
// Lower-case "us" only: "US" is a country.
const SPEAKS = /\b(?:I|[Mm]e|[Mm]y|[Yy]ou|[Yy]our|[Ww]e|[Oo]ur|us)\b/u;

/**
 * The model's line when it keeps the question's subject and adds little: every number and acronym,
 * a share of its topic words, and at most a few new words with no digits. Otherwise why not.
 */
export function acceptRewrite(
  reply: string, question: string, context: string, settings: BrowserChatSettings,
): { query: string; reason: null } | { query: null; reason: string } {
  const reject = (reason: string) => ({ query: null, reason });
  const lines = reply.split("\n").map(part => part.replace(/\*\*|__|`|^\s*#+/gu, "").trim()).filter(Boolean);
  const line = lines[0] ?? "";
  // A reply that goes on past a line that is not a question is the model answering instead.
  if (lines.length > 1 && !line.endsWith("?")) return reject("more than a question");
  const query = oneLine(line.replace(LABEL, "").replace(/^["'\u201c]+|["'\u201d]+$/gu, ""));
  const words = splitWords(query);
  const { max_words, max_chars, keep_topic_share, max_new_words } = settings.intent;
  if (words.length === 0) return reject("empty");
  if (words.length > max_words || query.length > max_chars) return reject("too long");
  // A statement is the model answering from memory, and words to the reader are the model chatting back.
  if (/[.:]$/u.test(query)) return reject("a statement");
  if (SPEAKS.test(query) && !SPEAKS.test(question)) return reject("speaks to the reader");
  // Adding a question mark changes nothing worth a second search.
  const bare = (text: string) => oneLine(text).toLowerCase().replace(/[?!\s]+$/u, "");
  if (bare(query) === bare(question)) return reject("the question, unchanged");
  const kept = new Set(stemsOf(query));
  const required = splitWords(question).filter(word => word.acronym || /\p{N}/u.test(word.text));
  if (required.some(word => !kept.has(stemWord(word.text)))) return reject("drops a number or a name");
  const topic = topicWords(question, settings).map(word => stemWord(word.text));
  if (topic.length > 0 && topic.filter(stem => kept.has(stem)).length / topic.length < keep_topic_share) {
    return reject("drops the question's subject");
  }
  if (context !== "" && !namesSubject(query, context, settings)) return reject("drops the earlier subject");
  const known = new Set([...stemsOf(question), ...stemsOf(context)]);
  const stop = new Set(settings.stop_words);
  const added = words.filter(word => !stop.has(word.text) && !known.has(stemWord(word.text)));
  if (added.length > max_new_words) return reject("adds new words");
  if (added.some(word => /\p{N}/u.test(word.text))) return reject("adds a number");
  // A name the reader never gave is a guess at the answer. The first word is capitalised anyway.
  if (added.some(word => word !== words[0] && /^\p{Lu}/u.test(word.written))) return reject("adds a name");
  return { query, reason: null };
}
