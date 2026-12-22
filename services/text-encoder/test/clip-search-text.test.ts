import { expect, test } from "bun:test";
import { clipSearchText } from "../src/clip-search-text";

test("a text within the limit is kept and a longer one is cut on code points, never inside a surrogate pair", () => {
  expect(clipSearchText("short", 8)).toBe("short");
  expect(clipSearchText("abcdefghij", 8)).toBe("abcdefgh");
  // Four emoji are eight UTF-16 units but four code points, which the process admits at a limit of four.
  expect(clipSearchText("\u{1F600}".repeat(4), 4)).toBe("\u{1F600}".repeat(4));
  // A cut at unit four would end on the first half of the second emoji.
  const clipped = clipSearchText(`a${"\u{1F600}".repeat(6)}`, 4);
  expect(clipped).toBe(`a${"\u{1F600}".repeat(3)}`);
  expect(/[\uD800-\uDFFF]/u.test(clipped)).toBe(false);
});
