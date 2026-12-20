/** Does response timing mark complete transport independently of JSON validation? */
import { expect, test } from "bun:test";
import { OwnedResponseBodyError, readOwnedResponse } from "../src/read-owned-response";

test("marks transport end before parsing or refusing an empty or over-limit body", async () => {
  let completed = 0;
  const mark = () => { completed++; };

  await expect(readOwnedResponse(new Response("{"), 1, mark)).rejects.toBeInstanceOf(SyntaxError);
  expect(completed).toBe(1);

  const oversized = readOwnedResponse(new Response("{}"), 1, mark);
  await expect(oversized).rejects.toBeInstanceOf(OwnedResponseBodyError);
  await expect(oversized).rejects.toMatchObject({ code: "too_large" });
  expect(completed).toBe(2);

  await expect(readOwnedResponse(new Response(), 1, mark)).rejects.toMatchObject({ code: "empty" });
  expect(completed).toBe(3);
});
