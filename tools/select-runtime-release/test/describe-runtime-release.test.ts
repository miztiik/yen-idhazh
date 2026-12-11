/** Does the program publish exactly the two step outputs the installers read, and nothing on failure? */
import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { describeRuntimeRelease } from "../src/describe-runtime-release";

const entry = resolve(import.meta.dir, "../src/run-select-runtime-release.ts");
const listing = [{
  tag_name: "b2",
  published_at: "2026-12-02T00:00:00Z",
  draft: false,
  assets: [{ name: "llama-b2-bin-ubuntu-x64.tar.gz", digest: null }],
}];

test("the build and the compact release JSON are the two output lines, in that order", async () => {
  expect(await describeRuntimeRelease({ GITHUB_TOKEN: "t" }, async () => listing)).toBe(
    "llama_cpp_build=b2\n"
    + 'llama_cpp_release={"build":"b2","asset":"llama-b2-bin-ubuntu-x64.tar.gz","sha256":null}\n',
  );
});

test.each([undefined, ""])("a token of %p is refused before any lookup", async token => {
  let lookups = 0;
  await expect(describeRuntimeRelease({ GITHUB_TOKEN: token }, async () => {
    lookups += 1;
    return listing;
  })).rejects.toThrow("GITHUB_TOKEN must be set to look the release up");
  expect(lookups).toBe(0);
});

test("without a token the program exits 1, names the reason and writes no output", () => {
  const run = Bun.spawnSync([process.execPath, "run", "--no-install", entry], {
    env: { ...process.env, GITHUB_TOKEN: "" },
  });
  expect(run.exitCode).toBe(1);
  expect(run.stdout.toString()).toBe("");
  expect(run.stderr.toString()).toBe("GITHUB_TOKEN must be set to look the release up\n");
});
