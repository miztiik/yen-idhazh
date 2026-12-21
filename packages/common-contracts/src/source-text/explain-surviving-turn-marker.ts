/** Why would a turn marker an article writes out in full still reach a model past the cleaner, or null when the cleaner removes it? */
import { removeChatControl } from "./remove-chat-control";
import { sanitizeText } from "./sanitize-text";

// What makes a token a token in every family the cleaner knows. One of these left standing after cleaning means the
// marker's structure came through with it, and a template that reads a delimiter is one a remnant can still reach.
const MARKER_DELIMITERS = new Set([..."<>[]|\uff5c"]);

// Two questions, because either alone passes a marker the boundary cannot hold. Is the marker recognised at all: one the
// pattern never matches is one an article may write out in full, and a marker made of ordinary words (`USER: `) has
// nowhere to widen toward, because a pattern that removed it would remove prose. Is anything structural left: a marker
// matched only in part leaves its delimiters behind.
export function explainSurvivingTurnMarker(marker: string): string | null {
  if (removeChatControl(marker) === marker) {
    return "the control-token pattern matches nothing in it, so an article may write it whole";
  }
  const left = [...new Set(sanitizeText(marker))].filter(character => MARKER_DELIMITERS.has(character)).sort();
  if (left.length > 0) return `sanitizing it leaves the token delimiters '${left.join("")}' standing`;
  return null;
}
