/** Is a message only small talk, and what does it get back? */
import { splitWords } from "./split-words";

export interface SmallTalk {
  phrases: readonly string[];
  reply: string;
}

/**
 * The reply of the last phrase when the message is nothing but listed phrases, as "hi, how are you"
 * is; otherwise null.
 */
export function smallTalkReply(question: string, groups: readonly SmallTalk[]): string | null {
  const phrases = groups
    .flatMap(group => group.phrases.map(phrase => ({ parts: phrase.split(" "), reply: group.reply })))
    .sort((a, b) => b.parts.length - a.parts.length);
  let rest = splitWords(question).map(word => word.text);
  let reply: string | null = null;
  while (rest.length > 0) {
    const next = phrases.find(({ parts }) => parts.every((part, at) => rest[at] === part));
    if (!next) return null;
    [rest, reply] = [rest.slice(next.parts.length), next.reply];
  }
  return reply;
}
