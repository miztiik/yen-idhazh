/** Does a run pick the median story per section, write it for the ear and keep story text inert? */
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { DigestItem } from "@idhazh/common-contracts/schemas/digest-day";
import { loadNarrationConfig } from "../src/load-narration-config";
import { escapeText } from "../src/render-narration-report";
import { selectMedianStories } from "../src/select-stories";
import { writeNarration } from "../src/write-narration";

const item = (item_id: string, section_id: string, words: number) => ({
  item_id, section_id, title: item_id, summary: "word ".repeat(words), source_name: "S", source_url: "https://example.org/",
}) as unknown as DigestItem;

test("each active section gets its median-length story, and an empty one is named", async () => {
  const sections = [
    { id: "ai", display_name: "AI", status: "active" },
    { id: "energy", display_name: "Energy", status: "active" },
    { id: "old", display_name: "Old", status: "retired" },
  ];
  const items = [item("long", "ai", 90), item("short", "ai", 5), item("middle", "ai", 40), item("other", "old", 3)];
  const { stories, emptySections } = selectMedianStories(items, sections);
  expect(stories.map(story => story.item_id)).toEqual(["middle"]);
  expect(emptySections).toEqual(["Energy"]);
});

test("narration gives a heading its own stop", () => {
  expect(writeNarration({ section_name: "World", title: "Talks resume?", summary: "Both sides\n\nmet." }))
    .toBe("World. Talks resume? Both sides met.");
});

test("story text cannot become a link, a tag or a table cell", () => {
  expect(escapeText("[click](https://x) <img> a|b")).not.toMatch(/[[\]()<>|]/);
});

test("the committed narration settings and news-reading cases load", async () => {
  const { cases, sections } = await loadNarrationConfig(fileURLToPath(new URL("../../../", import.meta.url)));
  expect(cases.length).toBeGreaterThan(0);
  expect(sections.some(section => section.status === "active")).toBe(true);
});
