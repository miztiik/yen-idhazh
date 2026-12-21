/** Does the selection pick the newest published CPU archive and refuse every metadata shape it cannot trust? */
import { expect, test } from "bun:test";
import { selectRuntimeRelease } from "../src/select-runtime-release";

const DAY = "2026-12-02T00:00:00Z";
const cpu = (build: string) => `llama-${build}-bin-ubuntu-x64.tar.gz`;
const digest = (fill: string) => `sha256:${fill.repeat(64)}`;

function release(build: string, publishedAt: string, names: string[], extra: Record<string, unknown> = {}) {
  return {
    tag_name: build,
    published_at: publishedAt,
    draft: false,
    assets: names.map(name => ({ name, digest: digest("a") })),
    ...extra,
  };
}

test("the newest published release with a CPU archive is chosen, whatever order it is listed in", () => {
  expect(selectRuntimeRelease([
    release("b1", "2026-12-01T00:00:00Z", [cpu("b1")]),
    release("b4", "2026-12-04T00:00:00Z", [cpu("b4")], { draft: true }),
    release("b3", "2026-12-03T00:00:00Z", ["llama-b3-bin-ubuntu-vulkan-x64.tar.gz"]),
    release("b2", DAY, [cpu("b2")], { prerelease: true }),
  ])).toEqual({ build: "b2", asset: cpu("b2"), sha256: "a".repeat(64) });
});

test("a draft or unpublished release is skipped without its assets being read", () => {
  expect(selectRuntimeRelease([
    { tag_name: "b9", published_at: "2026-12-09T00:00:00Z", draft: true, assets: null },
    { tag_name: "b8", published_at: null, draft: false, assets: "none" },
    release("b1", "2026-12-01T00:00:00Z", [cpu("b1")]),
  ]).build).toBe("b1");
});

test.each([
  [undefined, null],
  [null, null],
  [digest("b"), "b".repeat(64)],
])("an archive digest of %p is carried as %p", (published, kept) => {
  const asset = { name: cpu("b9"), digest: published };
  expect(selectRuntimeRelease([{ tag_name: "b9", published_at: DAY, assets: [asset] }]).sha256).toBe(kept);
});

test.each([
  ["no release at all", [], "no Ubuntu x64 CPU archive"],
  ["only an unpublished release", [release("b1", "", [cpu("b1")])], "no Ubuntu x64 CPU archive"],
  ["a candidate without an asset list", [{ tag_name: "b1", published_at: DAY }], "no asset list"],
  ["two CPU archives in one release", [release("b1", DAY, [cpu("b1"), cpu("b1")])], "multiple Ubuntu x64"],
  ["a tag that is not the archive build", [release("b9", DAY, [cpu("b1")])], "tag and CPU archive build disagree"],
  ["a digest without the sha256 prefix", [{ ...release("b1", DAY, []), assets: [{ name: cpu("b1"), digest: "md5:abc" }] }], "unsupported archive digest"],
  ["a digest that is not a SHA-256", [{ ...release("b1", DAY, []), assets: [{ name: cpu("b1"), digest: "sha256:bad" }] }], "lowercase SHA-256"],
  ["an uppercase SHA-256", [{ ...release("b1", DAY, []), assets: [{ name: cpu("b1"), digest: digest("A") }] }], "lowercase SHA-256"],
  ["an entry that is not an object", ["b1"], "entries must be objects"],
])("%s is refused", (_case, listing, message) => {
  expect(() => selectRuntimeRelease(listing)).toThrow(message);
});
