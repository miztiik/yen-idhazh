import { expect, test } from "bun:test";
import { cleanDraft, cleanLine } from "../src/sanitize-thinkle";

test("publishes plain lines only", () => {
  expect(cleanLine("  The Board\u2019s rule \u2014 \u201cno queues\u201d\u2026 ", 80))
    .toBe("The Board's rule - \"no queues\"...");
  for (const line of [
    "", "A".repeat(81), "Fee: \u20b95", "Ask @thinkler", "Join #queues", "Visit example.com", "https://x.test",
    "Write to a@b.example",
  ]) expect(cleanLine(line, 80)).toBeNull();
});

test("refuses a draft with a failing line or title", () => {
  const limits = { title: 24, a: 80, b: 100, reason: 200 };
  const draft = { item_id: "news-01", title: "Queues", a: "No queues.", b: "One heap." };
  expect(cleanDraft(draft, limits)).toEqual(draft);
  expect(cleanDraft({ ...draft, b: "See example.com" }, limits)).toBeNull();
  expect(cleanDraft({ ...draft, title: "A title that runs far too long" }, limits)).toBeNull();
});
