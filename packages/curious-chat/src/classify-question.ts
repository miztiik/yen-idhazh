/** What kind of question is this, and which of its words carry the topic? */
import type { BrowserChatSettings } from "./declare-chat-config";
import { readDateWords } from "./parse-time-window";
import { splitWords, type Word } from "./split-words";

export type QuestionKind = "question" | "overview" | "follow_up" | "count" | "chat";

export interface QuestionReading {
  kind: QuestionKind;
  /** The words left after date words, stop words and a count phrase. */
  topic: Word[];
  /** A follow-up points back to an earlier turn. A count can do this too. */
  pointsBack: boolean;
}

export function topicWords(text: string, settings: BrowserChatSettings): Word[] {
  const stop = new Set(settings.stop_words);
  return splitWords(readDateWords(text).rest).filter(word => word.acronym || !stop.has(word.text));
}

/** The rules run in order and the first match wins: chat, count, follow-up, overview, then question. */
export function classifyQuestion(
  question: string, hasEarlierTurn: boolean, settings: BrowserChatSettings,
): QuestionReading {
  if (madeOf(splitWords(question), settings.small_talk)) return { kind: "chat", topic: [], pointsBack: false };
  const asked = readDateWords(question);
  const words = splitWords(asked.rest);
  const stop = new Set(settings.stop_words);
  const carriesTopic = (word: Word) => word.acronym || !stop.has(word.text);
  const pointsBack = hasEarlierTurn && findPhrase(words, settings.follow_up_words) !== null;

  // A topic may sit inside a count phrase ("how many Nvidia stories"), so the phrase is matched without it.
  const phraseWords = new Set(settings.count_phrases.flatMap(phrase => phrase.split(" ")));
  const frame = words.filter(word => !word.acronym && (stop.has(word.text) || phraseWords.has(word.text)));
  const counted = findPhrase(frame, settings.count_phrases);
  if (counted) {
    const topic = words.filter(word => !counted.includes(word) && carriesTopic(word));
    return { kind: "count", topic, pointsBack };
  }

  const topic = words.filter(carriesTopic);
  // "Why?" alone asks about the last answer, but a named date makes it a question of its own.
  const bareWhy = hasEarlierTurn && topic.length === 0 && asked.periods.length === 0
    && findPhrase(words, settings.bare_follow_up_words) !== null;
  if (pointsBack || bareWhy) return { kind: "follow_up", topic, pointsBack: true };
  if (findPhrase(words, settings.overview_words) || topic.length === 0) return { kind: "overview", topic, pointsBack };
  return { kind: "question", topic, pointsBack };
}

/** True when the words are nothing but listed phrases, as "hello, how are you" is. */
function madeOf(words: readonly Word[], phrases: readonly string[]): boolean {
  let rest = words.map(word => word.text);
  const longest = [...phrases].map(phrase => phrase.split(" ")).sort((a, b) => b.length - a.length);
  while (rest.length > 0) {
    const next = longest.find(parts => parts.every((part, at) => rest[at] === part));
    if (!next) return false;
    rest = rest.slice(next.length);
  }
  return words.length > 0;
}

/** The words of the first listed phrase found in order, or null. An acronym never matches. */
function findPhrase(words: readonly Word[], phrases: readonly string[]): Word[] | null {
  const spoken = words.map(word => (word.acronym ? "" : word.text));
  for (const phrase of phrases) {
    const parts = phrase.split(" ");
    const start = spoken.findIndex((_, at) => parts.every((part, offset) => spoken[at + offset] === part));
    if (start >= 0) return words.slice(start, start + parts.length);
  }
  return null;
}
