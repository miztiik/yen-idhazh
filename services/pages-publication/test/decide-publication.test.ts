/** Which commits does the publication rule publish, judged on real Git history? */
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createGitRunner, createPublishedCodeComparer } from "../src/compare-published-code";
import type { UnusableEvidence } from "../src/compare-published-code";
import { decidePublication } from "../src/decide-publication";
import { PAGES_CONTRACT_VERSION } from "../src/declare-publication-contracts";
import type { PublicationEvidence } from "../src/declare-publication-contracts";
import { selectCiAnchor } from "../src/find-ci-evidence";
import type { CiRun } from "../src/find-ci-evidence";
import { loadPagesConfig } from "../src/load-pages-config";
import { commitFiles, DATASET, initRepository, git } from "./git-repository";

const config = await loadPagesConfig(new URL("../../../config/pages-publication.json", import.meta.url));
const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

async function repository() {
  const root = await mkdtemp(join(tmpdir(), "pages-decide-"));
  folders.push(root);
  return { root, first: await initRepository(root) };
}

async function decide(root: string, tip: string, options: {
  event?: string; branch?: string; evidence?: Partial<PublicationEvidence>; unusable?: UnusableEvidence[];
} = {}) {
  const sameCode = createPublishedCodeComparer({
    git: createGitRunner({ root, timeoutMs: config.git_timeout_ms }), dataOnly: config.data_only,
    unusable: reason => options.unusable?.push(reason),
  });
  return decidePublication({
    request: {
      version: PAGES_CONTRACT_VERSION, event_name: options.event ?? "schedule", tip,
      dispatched_ref: options.branch ?? "main", default_branch: "main", repository: "example/site",
    },
    sameCode,
    readEvidence: async () => ({ conclusion: "not_verified", checked: null, deployed: null, ...options.evidence }),
  });
}

const run = (number: number, conclusion: string, event = "push", status = "completed"): CiRun =>
  ({ id: number, run_number: number, head_sha: String(number).padStart(40, "0"), status, conclusion, event });

test("CI evidence skips documentation-only runs but never steps past a pending or failed push", async () => {
  const gates: Record<number, string> = { 1: "success", 2: "skipped", 3: "success", 4: "missing" };
  const read = async (id: number) => gates[id]!;
  expect(await selectCiAnchor([run(2, "success"), run(1, "success")], read))
    .toEqual({ conclusion: "success", checked: run(1, "success").head_sha });
  expect((await selectCiAnchor([run(2, "failure"), run(1, "success")], read)).conclusion).toBe("blocked");
  expect((await selectCiAnchor([run(2, "", "push", "in_progress"), run(1, "success")], read)).conclusion)
    .toBe("blocked");
  expect((await selectCiAnchor([run(3, "success", "workflow_dispatch"), run(2, "failure")], read)).checked)
    .toBe(run(3, "success").head_sha);
  expect((await selectCiAnchor([run(4, "success")], read)).conclusion).toBe("blocked");
  expect((await selectCiAnchor([run(2, "success")], read)).conclusion).toBe("not_verified");
});

test.each(["schedule", "workflow_run"])("%s reuses deployed code after data and documentation moved", async event => {
  const { root, first } = await repository();
  const tip = await commitFiles(root, {
    "frontend/public/publication.json": "{}\n",
    "state/raw/ledger/row.json": "{}\n",
    [`${DATASET}/squash-main-history.meta.json`]: "{}\n",
    [`${DATASET}/corpus.meta.json`]: "{}\n",
    [`${DATASET}/active/part-1.jsonl`]: "{}\n",
    [`${DATASET}/active/rotation.json`]: "{}\n",
    "docs/page.md": "# Updated\n",
  });
  expect(await decide(root, tip, { event, evidence: { deployed: first } }))
    .toMatchObject({ publish: true, ref: tip, reason_code: "same_as_deployed" });
});

test.each([
  "frontend/src/page.ts", ".github/workflows/ci.yml", "corpus/reference-dataset-1/config.json",
  "corpus/corpus.meta.json", `${DATASET}/script.py`, "new-code.py",
])("a change to %s needs new CI proof", async path => {
  const { root, first } = await repository();
  const tip = await commitFiles(root, { [path]: "changed\n" });
  expect(await decide(root, tip, { evidence: { conclusion: "success", checked: first, deployed: first } }))
    .toMatchObject({ publish: false, reason_code: "code_differs_from_ci" });
  expect(await decide(root, tip, { evidence: { conclusion: "success", checked: tip, deployed: first } }))
    .toMatchObject({ publish: true, reason_code: "ci_verified_data_only" });
});

test.each(["state", "frontend/public"])("generated directory %s cannot be replaced by a file", async path => {
  const { root, first } = await repository();
  const tip = await commitFiles(root, { [path]: "not a data directory\n" });
  expect((await decide(root, tip, { evidence: { deployed: first } })).publish).toBe(false);
});

test("a corpus change with no readable dataset root needs new CI proof", async () => {
  const { root } = await repository();
  const broken = await commitFiles(root, { "config/corpus-harvester/harvest-corpus.json": "{}\n" });
  const tip = await commitFiles(root, { [`${DATASET}/corpus.meta.json`]: "{}\n" });
  const unusable: UnusableEvidence[] = [];
  expect((await decide(root, tip, { evidence: { deployed: broken }, unusable })).publish).toBe(false);
  expect(unusable).toEqual(["corpus_config_invalid"]);
});

test("blocked CI, other branches and missing evidence never publish automatically", async () => {
  const { root, first } = await repository();
  expect((await decide(root, first, { evidence: { conclusion: "blocked", deployed: first } })).reason_code)
    .toBe("ci_blocked");
  expect((await decide(root, first, { branch: "other", evidence: { conclusion: "success", checked: first } })).reason_code)
    .toBe("non_default_branch");
  expect((await decide(root, first)).reason_code).toBe("ci_not_verified");
  await expect(decide(root, first, { evidence: { deployed: "invalid" } })).rejects.toThrow();
});

test("a shallow checkout fetches the named anchor, and an unavailable one does not hide passing CI", async () => {
  const { root: origin, first } = await repository();
  const tip = await commitFiles(origin, { "frontend/public/publication.json": "{}\n" });
  const shallow = await mkdtemp(join(tmpdir(), "pages-shallow-"));
  folders.push(shallow);
  await git(dirname(shallow), "clone", "--quiet", "--no-local", "--depth=1", origin, shallow);
  expect((await decide(shallow, tip, { evidence: { conclusion: "success", checked: first } })).publish).toBe(true);
  const unusable: UnusableEvidence[] = [];
  const evidence: Partial<PublicationEvidence> = { conclusion: "success", checked: tip, deployed: "f".repeat(40) };
  expect((await decide(origin, tip, { evidence, unusable })).publish).toBe(true);
  expect(unusable).toEqual(["anchor_unavailable"]);
});

test("a manual publish runs from the default branch only, and other events never publish", async () => {
  const root = await mkdtemp(join(tmpdir(), "pages-manual-"));
  folders.push(root);
  await mkdir(root, { recursive: true });
  const tip = "b".repeat(40);
  expect(await decide(root, tip, { event: "workflow_dispatch" }))
    .toMatchObject({ publish: true, ref: tip, reason_code: "manual_dispatch", evidence: null });
  expect((await decide(root, tip, { event: "workflow_dispatch", branch: "other" })).publish).toBe(false);
  for (const event of ["push", "pull_request"]) {
    expect((await decide(root, tip, { event })).reason_code).toBe("unsupported_event");
  }
});
