/** Does a large Git blob come back as bytes the Parquet reader can read? */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { commitAndPush, gitRunner, liveRepository, removeRepositories } from "./live-repository";

afterEach(removeRepositories);

test("a blob of 1 MiB or more is read as a Uint8Array", async () => {
  const repo = await liveRepository();
  await Bun.write(join(repo.work, "large.bin"), new Uint8Array(2 << 20));
  await commitAndPush(repo.work, ["large.bin"]);
  const read = await gitRunner(repo.work)(["cat-file", "blob", "HEAD:large.bin"]);
  expect([read.code, read.stdout instanceof Uint8Array, read.stdout.byteLength]).toEqual([0, true, 2 << 20]);
}, 120_000);
