/** Which chat-control tokens does the cleaner replace with a space, leaving every other bracketed word as written? */
import { BRACKET_CONTROL_PATTERN, CHAT_CONTROL_PATTERN } from "./declare-chat-control-pattern";

export function removeChatControl(text: string): string {
  return text.replace(CHAT_CONTROL_PATTERN, match => (match.startsWith("[") && !BRACKET_CONTROL_PATTERN.test(match) ? match : " "));
}
