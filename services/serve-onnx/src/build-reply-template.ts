/** Which reply template splits reasoning from the answer for an export that ships none? */
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function buildReplyTemplate(input: { start: string; open: string; close: string; endOfTurn: string }) {
  return {
    defaults: { role: "assistant" },
    start_anchor: input.start,
    fields: {
      reasoning_content: { open: input.open, close: input.close, content: "text" },
      content: { close_pattern: `\\s*(?:${escape(input.endOfTurn)})`, content: "text" },
    },
  };
}
