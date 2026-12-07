/** Which current article labels and served section counts can readers accept? */
import { expect, test } from "bun:test";
import { DigestContentLabelsSchema, DigestSectionListSchema } from "@idhazh/common-contracts/schemas/digest-content-labels";

test("current labels preserve tags without a section and allow an empty tag list", () => {
  for (const labels of [
    { section_id: null, tags: ["trade", "chips"] },
    { section_id: "business-economy", tags: [] },
    { section_id: "recorded-section", tags: ["ai-roi"] },
  ]) {
    expect(DigestContentLabelsSchema.parse(labels)).toEqual(labels);
  }
});

test("current labels reject incomplete pairs, invalid slugs and duplicate tags", () => {
  for (const labels of [
    { tags: [] }, { section_id: null },
    { section_id: ["ai"], tags: [] },
    { section_id: "not/a-section", tags: [] },
    { section_id: null, tags: null },
    { section_id: null, tags: ["not a tag"] },
    { section_id: null, tags: ["trade", "chips", "trade"] },
  ]) {
    expect(DigestContentLabelsSchema.safeParse(labels).success).toBe(false);
  }
});

test("the section list preserves distinct memberships and allows a sectionless day", () => {
  const sections = [{ id: "business-economy", count: 2 }, { id: "ai", count: 1 }];
  expect(DigestSectionListSchema.parse(sections)).toEqual(sections);
  expect(DigestSectionListSchema.parse([])).toEqual([]);
});

test("the section list rejects duplicate IDs, invalid references and invalid counts", () => {
  for (const sections of [
    [{ id: "ai", count: 1 }, { id: "ai", count: 2 }],
    [{ id: "not/a-section", count: 1 }],
    [{ id: null, count: 1 }],
    [{ id: "ai" }],
    ...[0, -1, 0.5, "1"].map(count => [{ id: "ai", count }]),
  ]) {
    expect(DigestSectionListSchema.safeParse(sections).success).toBe(false);
  }
});
