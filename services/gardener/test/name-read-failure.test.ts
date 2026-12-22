/** Does a failed read of a committed file say that nothing is there, or that it could not be read? */
import { describe, expect, test } from "bun:test";
import { nameReadFailure } from "../src/name-read-failure";

// Text no word may repeat.
const MARKER = "marker-text-from-a-message";
const failure = (code: string) => Object.assign(new Error(MARKER), { code });

describe("a failed read", () => {
  test.each(["ENOENT", "ENOTDIR", "EISDIR"])("is missing when the code is %s: the file is not there, or a folder is", code => {
    expect(nameReadFailure(failure(code))).toBe("missing");
  });

  test.each(["EACCES", "EPERM", "EIO", "EMFILE"])("is unreadable for any other code, %s here", code => {
    expect(nameReadFailure(failure(code))).toBe("unreadable");
  });

  test("is unreadable when it carries no code, or is not an error at all", () => {
    expect(nameReadFailure(new Error(MARKER))).toBe("unreadable");
    expect(nameReadFailure(MARKER)).toBe("unreadable");
  });
});
