/** Does a finished Pages run reach the pages-publications ledger on main with the right row? */
import { afterEach, expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PagesPublicationRowContract } from "@idhazh/common-contracts";
import { readLedgerParquet } from "@idhazh/ledger-file-writer";
import { buildPublicationRow } from "../src/build-publication-row";
import { createGitRunner } from "../src/compare-published-code";
import { createPagesApp } from "../src/create-pages-app";
import type { PagesDiagnosticEvent } from "../src/create-pages-event";
import { RECORD_PUBLICATION_PATH } from "../src/declare-api-paths";
import { RecordPublicationResultSchema } from "../src/declare-publication-contracts";
import type { RecordPublicationRequest } from "../src/declare-publication-contracts";
import { loadPagesConfig } from "../src/load-pages-config";
import { PAGES_RECORD_PRODUCER } from "../src/record-publication";
import { exitCodeFor, readRecordRequest } from "../src/run-record-publication";
import { commitFiles, git } from "./git-repository";

const config = await loadPagesConfig(new URL("../../../config/pages-publication.json", import.meta.url));
const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
});

const environment = {
  PAGES_WORKFLOW_RUN_ID: "200", PAGES_WORKFLOW_RUN_ATTEMPT: "1", PAGES_TRIGGER_EVENT: "schedule",
  PAGES_PUBLISH_DECIDED: "false", PAGES_DECISION_REASON: "ci_blocked",
  PAGES_DECIDE_RESULT: "success", PAGES_BUILD_RESULT: "skipped", PAGES_DEPLOY_RESULT: "skipped",
};
const request = (changes: Partial<RecordPublicationRequest> = {}): RecordPublicationRequest =>
  ({ ...readRecordRequest(environment), recorded_at_utc: "2026-11-12T08:00:00Z", ...changes });

test("the row classifies every finished run from its job results", () => {
  const checkout = "a".repeat(40);
  const row = (changes: Partial<RecordPublicationRequest>) =>
    buildPublicationRow(request(changes), { now: new Date(), checkout });
  expect(row({})).toMatchObject({
    date: "2026-11-12", target_sha: checkout, outcome: "skipped_by_decide", decision_reason: "ci_blocked",
    site_bytes: null, site_files: null,
  });
  expect(row({ deploy_result: "success", publish_decided: true, site_bytes: 5, site_files: 2 }))
    .toMatchObject({ outcome: "deployed", site_bytes: 5, site_files: 2 });
  expect(row({ decide_result: "failure", reason_code: "" }))
    .toMatchObject({ outcome: "decide_failed", decision_reason: "not_evaluated" });
  expect(row({ build_result: "failure" }).outcome).toBe("build_failed");
  expect(row({ build_result: "cancelled" }).outcome).toBe("cancelled");
  expect(row({ decide_result: "skipped", build_result: "", publish_decided: null }))
    .toMatchObject({ outcome: "ignored_trigger", build_conclusion: "not_run" });
  expect(row({ site_bytes: 5 }).site_bytes).toBeNull();
  expect(row({ trigger_event: "repository_dispatch", target_sha: "B".repeat(40) }))
    .toMatchObject({ trigger_event: "other", target_sha: "b".repeat(40) });
});

test("step variables must name a run, and only an undelivered record fails the step", () => {
  expect(() => readRecordRequest({ ...environment, PAGES_WORKFLOW_RUN_ID: "" })).toThrow();
  expect(readRecordRequest({ ...environment, PAGES_SITE_BYTES: "12x", PAGES_PUBLISH_DECIDED: "" }))
    .toMatchObject({ site_bytes: null, publish_decided: null, workflow_run_attempt: 1 });
  const result = (status: "landed" | "stale" | "integrity-refused") => ({
    version: "2026-12-23" as const, date: "2026-11-12", outcome: "deployed" as const,
    decision_reason: "manual_dispatch" as const, files: [],
    delivery: { status, commit: null, push_count: 0, refusal_paths: [], detail: "" },
  });
  expect(exitCodeFor({ ...result("landed"), delivery: null })).toBe(0);
  expect([exitCodeFor(result("landed")), exitCodeFor(result("stale")), exitCodeFor(result("integrity-refused"))])
    .toEqual([0, 1, 2]);
});

async function origin() {
  const root = await mkdtemp(join(tmpdir(), "pages-record-"));
  folders.push(root);
  const bare = join(root, "origin.git");
  const work = join(root, "work");
  await git(root, "init", "--quiet", "--bare", "-b", "main", bare);
  await git(root, "clone", "--quiet", bare, work);
  await mkdir(join(work, "config"), { recursive: true });
  for (const name of ["ledgers.json", "idhazh.json", "data-delivery.json", "push-retry.json"]) {
    await copyFile(new URL(`../../../config/${name}`, import.meta.url), join(work, "config", name));
  }
  await git(work, "add", "--", "config");
  await git(work, "commit", "--quiet", "-m", "seed config");
  await git(work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
  return { root, bare, work, source: await git(work, "rev-parse", "HEAD") };
}

function record(work: string, deliver: boolean, events: PagesDiagnosticEvent[] = []) {
  const app = createPagesApp({
    config, gh: async () => { throw new Error("Recording reads nothing from GitHub"); },
    git: createGitRunner({ root: work, timeoutMs: config.git_timeout_ms }),
    record: { root: work, stateRoot: "state", deliver }, writeEvent: event => events.push(event),
  });
  return app.fetch(new Request(`http://127.0.0.1:8802${RECORD_PUBLICATION_PATH}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request()),
  }));
}

test("a record lands as one new file on a newer main without moving the checkout", async () => {
  const { root, bare, work, source } = await origin();
  const mover = join(root, "mover");
  await git(root, "clone", "--quiet", bare, mover);
  const moved = await commitFiles(mover, { "unrelated.txt": "A newer commit unrelated to Pages.\n" });
  await git(mover, "push", "--quiet", "origin", "HEAD:refs/heads/main");

  const events: PagesDiagnosticEvent[] = [];
  const response = await record(work, true, events);
  expect(response.status).toBe(200);
  const result = RecordPublicationResultSchema.parse(await response.json());
  expect(result).toMatchObject({ outcome: "skipped_by_decide", delivery: { status: "landed", push_count: 1 } });
  const [path] = result.files;
  expect(path).toStartWith("state/raw/pages-publications/2026/11/12/");
  expect(await git(root, "--git-dir", bare, "rev-list", "--parents", "-n", "1", "main"))
    .toBe(`${result.delivery!.commit} ${moved}`);
  expect(await git(root, "--git-dir", bare, "diff-tree", "--no-commit-id", "--name-only", "-r", "main")).toBe(path!);
  expect(await git(root, "--git-dir", bare, "log", "-1", "--format=%s", "main"))
    .toBe("pages-publication: record 2026-11-12 run 200 (skipped_by_decide)");
  expect(await git(work, "rev-parse", "HEAD")).toBe(source);
  const filed = await readLedgerParquet(join(work, path!), "pages-publications", PagesPublicationRowContract);
  expect(filed.envelope.identity).toMatchObject({ git_sha: source, producer: PAGES_RECORD_PRODUCER, run_id: "2026-11-12-200" });
  expect(events.map(event => event.type)).toEqual(["pages_publication_record_finished"]);
}, 120_000);

test("a listener started without delivery writes the file and pushes nothing", async () => {
  const { root, bare, work, source } = await origin();
  const result = RecordPublicationResultSchema.parse(await (await record(work, false)).json());
  expect(result.delivery).toBeNull();
  expect(await Bun.file(join(work, result.files[0]!)).exists()).toBe(true);
  expect(await git(root, "--git-dir", bare, "rev-parse", "main")).toBe(source);
}, 120_000);
