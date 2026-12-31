/** What did the model's plan say the reader wants to understand, and what should be searched? */
import { topicWords } from "./classify-question";
import { cleanLine } from "./clean-line";
import type { BrowserChatSettings } from "./declare-chat-config";
import { QUESTION_TYPES, type QuestionType } from "./declare-turn-trace";
import { namesAddress, withoutAddresses } from "./find-address";
import { acceptRewrite, namesSubject } from "./rewrite-query";
import { splitWords, stemWord } from "./split-words";

export interface ReadIntent {
  intent: string | null;
  type: QuestionType | null;
  /** The restated question, when the guards accept it. */
  question: string | null;
  searches: string[];
  /** The reader is only chatting. */
  chat: boolean;
  /** Why the restated question is not used; null when none was rejected. */
  rejected: string | null;
}

const LINE = /^(?:[-*]\s*)?(intent|type|question|search)\s*\d*\s*:\s*(.*)$/iu;
const INTENT_CHARS = 200;

const oneLine = (text: string) => cleanLine(text).replace(/^["'\u201c]+|["'\u201d]+$/gu, "").trim();

/**
 * Only the labelled lines are read, so a model that goes on to answer is cut off at the first other line
 * after its searches. `context` is what a follow-up points back to.
 */
export function readIntent(
  reply: string, question: string, context: string, settings: BrowserChatSettings,
): ReadIntent {
  const fields: Record<string, string> = {};
  const searches: string[] = [];
  for (const line of reply.replace(/\*\*|__|`/gu, "").split("\n").map(part => part.trim()).filter(Boolean)) {
    const match = LINE.exec(line);
    if (!match) {
      if (searches.length > 0) break;
      continue;
    }
    const [label, value] = [match[1]!.toLowerCase(), match[2]!.trim()];
    if (label === "search") searches.push(value);
    else if (value) fields[label] ??= value;
  }

  const named = fields.type?.toLowerCase().match(/[a-z]+/u)?.[0];
  const chat = named === "chat" || reply.trim().toUpperCase() === "CHAT";
  // A model can type a yes-or-no question as "yes/no"; it is a fact question, answered first.
  const type = named === "yes" ? "fact" : QUESTION_TYPES.find(one => one === named) ?? null;
  const restated = fields.question === undefined
    ? { query: null, reason: chat ? null : "no question" }
    : acceptRewrite(fields.question, question, context, settings);

  const { max_searches, max_search_words, max_chars } = settings.intent;
  const subject = new Set(topicWords(question, settings).map(word => stemWord(word.text)));
  // A search names the question's subject, or for a follow-up the earlier one, else the model wandered off.
  const onSubject = (search: string) => (context === ""
    ? splitWords(search).some(word => subject.has(stemWord(word.text))) : namesSubject(search, context, settings));
  const seen = new Set([question.toLowerCase()]);
  const accepted = searches.map(oneLine).filter(search => {
    const words = splitWords(search);
    if (words.length === 0 || words.length > max_search_words || search.length > max_chars || namesAddress(search)
      || seen.has(search.toLowerCase()) || !onSubject(search)) return false;
    seen.add(search.toLowerCase());
    return true;
  }).slice(0, max_searches);

  return {
    intent: fields.intent ? oneLine(withoutAddresses(fields.intent)).slice(0, INTENT_CHARS) : null,
    type, question: restated.query, searches: accepted, chat, rejected: restated.reason,
  };
}
