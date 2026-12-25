/** Does the shared private path contract preserve its checkout-relative POSIX rule? */
import { expect, test } from "bun:test";
import { PrivatePathSchema } from "../src";

test("private paths stay nonempty, relative and POSIX-separated", () => {
  for (const path of ["state", "state/compact/feed-health"]) {
    expect(PrivatePathSchema.safeParse(path).success).toBe(true);
  }
  for (const path of ["", "/state", "C:/state", "state\\compact"]) {
    expect(PrivatePathSchema.safeParse(path).success, path).toBe(false);
  }
});
