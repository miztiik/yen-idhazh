/** How does a streamed reply reach the job log without starting a workflow command? */
import { escapeWorkflowData } from "@idhazh/common-contracts";
import type { CompletionDelta } from "@idhazh/llama-serving/client";

const LINE_CHARS = 160;
const FLUSH_MS = 5_000;

/**
 * Model text is untrusted: every line starts with a fixed label, so it can never start with `::`, and is escaped, so
 * it can never break out of its line. A part line is printed once it is long or old enough to read as live.
 */
export function streamedReplyLog(label: string, write: (line: string) => void = line => console.log(line)) {
  let kind: "think" | "answer" = "think";
  let held = "";
  let printed = performance.now();
  const line = (part: string, text: string) => {
    write(`[${label} ${part}] ${escapeWorkflowData(text)}`);
    printed = performance.now();
  };
  const flush = () => {
    if (held) line(kind, held);
    held = "";
  };
  function take(next: typeof kind, text: string) {
    if (next !== kind) flush();
    kind = next;
    const lines = (held + text).split("\n");
    held = lines.pop()!;
    for (const whole of lines) line(kind, whole);
    while (held.length > LINE_CHARS) {
      const space = held.lastIndexOf(" ", LINE_CHARS);
      const cut = space > 0 ? space : LINE_CHARS;
      line(kind, held.slice(0, cut));
      held = held.slice(cut).trimStart();
    }
    if (performance.now() - printed >= FLUSH_MS) flush();
  }
  return {
    delta({ reasoning_content, content }: CompletionDelta) {
      if (reasoning_content) take("think", reasoning_content);
      if (content) take("answer", content);
    },
    end: flush,
    note: (part: string, text: string) => { flush(); line(part, text); },
  };
}
export type StreamedReplyLog = ReturnType<typeof streamedReplyLog>;
