/** Does listener startup retain the shared private path contract? */
import { expect, test } from "bun:test";
import { PrivatePathSchema } from "@idhazh/common-contracts";
import { PrivatePathSchema as ServerPrivatePathSchema } from "../src/api-startup";

test("startup re-exports the shared schema", () => {
  expect(ServerPrivatePathSchema).toBe(PrivatePathSchema);
  expect(ServerPrivatePathSchema.safeParse("state/compact").success).toBe(true);
});
