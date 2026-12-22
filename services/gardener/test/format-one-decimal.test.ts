/** Does a size read to one decimal place the way the Python summary reads it, an exact tie going to the even digit? */
import { describe, expect, test } from "bun:test";
import { formatOneDecimal } from "../src/format-one-decimal";

describe("a size to one decimal place", () => {
  test.each([
    [0, 1024, "0.0"],
    [1024, 1024, "1.0"],
    [1536, 1024, "1.5"],
    [1280, 1024, "1.2"],
    [1792, 1024, "1.8"],
    [1310720, 1048576, "1.2"],
    [1835008, 1048576, "1.8"],
    [-1280, 1024, "-1.2"],
    [-1, 1048576, "-0.0"],
  ])("%d over %d reads %s, as Python formats the float of the same ratio", (top, bottom, text) => {
    expect(formatOneDecimal(top, bottom)).toBe(text);
  });

  test("reads every ratio that is not a tie as a float does", () => {
    for (let bytes = 1024; bytes < 12_000_000; bytes += 7919) {
      const tie = (bytes * 20) % 1024 === 0 && ((bytes * 20) / 1024) % 2 === 1;
      if (!tie) expect(formatOneDecimal(bytes, 1024), String(bytes)).toBe((bytes / 1024).toFixed(1));
    }
  });

  test("is exact past the size a float can hold whole, and refuses a unit that is not above zero", () => {
    expect(formatOneDecimal(2n ** 60n + 1n, 1n)).toBe(`${2n ** 60n + 1n}.0`);
    expect(() => formatOneDecimal(1, 0)).toThrow(RangeError);
  });
});
