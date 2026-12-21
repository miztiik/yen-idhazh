/** Does an unknown-failure detail retain the census cell's established meaning? */
import { describe, expect, test } from "bun:test";
import { foldItemHealthDetail } from "../src/fold-item-health-detail";

describe("item-health detail", () => {
  test("sanitizes and folds a source detail into a printable cell", () => {
    expect(foldItemHealthDetail(" =  @ Caf\u00e9 \u2014 https://example.com/a\nnext"))
      .toBe("Cafe - [link] next");
    expect(foldItemHealthDetail(" = + @ ")).toBe("unspecified failure");
  });

  test("retains class-zero marks as uncarried evidence but removes combining accents", () => {
    expect(foldItemHealthDetail("a\u0301 b\u0903 c")).toBe("a b? c");
  });

  test("uses the item-health column's bound", () => {
    expect(foldItemHealthDetail("word ".repeat(500))).toBe("word ".repeat(400).trim());
  });
});
