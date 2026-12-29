/** How do the history owners' tests run them, as the history job does, over a data root cloned beside its code root? */
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServerEvidenceSchema, serverEvidenceFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { SQUASH_DECLARATION_FILE } from "../src/get-main-history-squash-due";
import { makeCheckoutRoot, REVISION, writeLedgerDoorConfig, writeServiceConfig } from "./build-gardener-service";
import { FIRST_COMMIT_FILES, HistoryFixture, shellPath } from "./build-history-repository";
import type { Step } from "./build-history-repository";
import { declareHistory } from "./drive-main-history-squash";

const OWNERS = {
  check: fileURLToPath(new URL("../src/run-gardener-history-check.ts", import.meta.url)),
  rewrite: fileURLToPath(new URL("../src/run-gardener-history-rewrite.ts", import.meta.url)),
};
export const EVIDENCE_DIRECTORY = "backend/var/gardener/history/rewrite";
export const EVIDENCE = `${EVIDENCE_DIRECTORY}/${serverEvidenceFilename("gardener")}`;
// The owner holds `TODAY` within a day of its own clock, so these histories are dated from the real day.
export const TODAY = new Date().toISOString().slice(0, 10);
// The control run id a measured job runs under: its day is not the day the test runs, and it ends in the run id.
export const CONTROL_ID = "2026-11-30-17";

// Nothing the runner set for this test run may steer an owner, so only what a case names is in its environment.
const STEERING = /^(?:GITHUB_|IDHAZH_MACHINE_|RUN_ID$|FORCE$|TODAY$|BUN_OPTIONS$)/;
const inheritedEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !STEERING.test(name)));

/** What the committed workflow gives the rewrite step of the history job. */
export const HISTORY_JOB_ENVIRONMENT: Readonly<Record<string, string>> = {
  GITHUB_ACTIONS: "true", GITHUB_JOB: "history", GITHUB_EVENT_NAME: "schedule", GITHUB_REF: "refs/heads/main",
  GITHUB_REPOSITORY: "owner/repo", GITHUB_WORKFLOW_REF: "owner/repo/.github/workflows/idhazh-gardener.yml@refs/heads/main",
  GITHUB_SHA: REVISION, GITHUB_RUN_ID: "17", GITHUB_RUN_ATTEMPT: "1", TODAY,
};
/** What a job whose machine runtime was prepared adds. */
export const MEASURED: Readonly<Record<string, string>> = { IDHAZH_MACHINE_APIS_READY: "true", RUN_ID: CONTROL_ID };

/** The instant `days` before TODAY at `time`, UTC. */
export function daysAgo(days: number, time = "12:00:00"): string {
  return new Date(Date.parse(`${TODAY}T${time}Z`) - days * 86_400_000).toISOString().replace(".000Z", "Z");
}

/**
 * Three commits at or before the cut of a 60-day window and one after it. The first holds every committed file a
 * rewrite reads, so `files` can stand a broken one in its place.
 */
export function buildAgedSteps(options: { policy?: Record<string, unknown>; files?: Readonly<Record<string, string>> } = {}): Step[] {
  return [
    {
      subject: "the first commit", at: daysAgo(120),
      files: {
        ...FIRST_COMMIT_FILES, [SQUASH_DECLARATION_FILE]: JSON.stringify(declareHistory(options.policy)),
        "docs/the-root.md": "the root\n", ...options.files,
      },
    },
    { subject: "an old change", at: daysAgo(100) },
    { subject: "a change before the cut", at: daysAgo(65) },
    { subject: "a recent change", at: daysAgo(10, "09:00:00") },
  ];
}

/** An origin holding `steps`, and a data root cloned from it that sits beside the code roots. `tip` is origin's main. */
export async function buildOwnedHistory(steps: readonly Step[] = buildAgedSteps()) {
  const fixture = await HistoryFixture.create();
  await fixture.publish(steps);
  const dataRoot = await makeCheckoutRoot();
  await fixture.git(fixture.root, ["clone", "--quiet", pathToFileURL(fixture.origin).href, dataRoot]);
  return { fixture, dataRoot, tip: fixture.shas.get(steps.at(-1)!.subject)! };
}

export async function buildCodeRoot(): Promise<string> {
  const root = await makeCheckoutRoot();
  await writeServiceConfig(root);
  await writeLedgerDoorConfig(root);
  return root;
}

/** How the history job names a data root checked out beside its code root. */
export const besideCodeRoot = (dataRoot: string): string => `../${basename(dataRoot)}`;

/**
 * One owner process started in `root`, naming `historyRoot` and given the history job's variables, git's quiet home
 * folder and `env` over them, with everything it wrote. `last` is its last line on stderr, where a refusal is printed.
 */
export async function runHistoryOwner(
  owner: keyof typeof OWNERS, fixture: HistoryFixture, root: string, historyRoot: string, env: Readonly<Record<string, string>> = {},
) {
  const child = Bun.spawn([process.execPath, OWNERS[owner], "--history-root", historyRoot], {
    cwd: root, stdout: "pipe", stderr: "pipe", env: { ...inheritedEnv, ...HISTORY_JOB_ENVIRONMENT, ...await fixture.quietHome(), ...env },
  });
  try {
    const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, stderr, exitCode, last: stderr.split("\n").filter(line => line !== "").at(-1) };
  } finally {
    child.kill();
  }
}

export async function readEvidence(root: string) {
  return createServerEvidenceSchema(z.never()).parse(await Bun.file(join(root, EVIDENCE)).json());
}

/** A commit on the racer clone's main under an author and committer of its own, ready to push and not yet pushed. */
export async function commitInRacer(fixture: HistoryFixture, racer: string, files: Readonly<Record<string, string>>): Promise<string> {
  for (const [path, text] of Object.entries(files)) await writeFile(join(racer, path), text);
  await fixture.git(racer, ["add", "--", ...Object.keys(files)]);
  await fixture.git(racer, ["commit", "--quiet", "-m", "a racing change"], {
    env: {
      GIT_AUTHOR_NAME: "Racing Author", GIT_AUTHOR_EMAIL: "racing-author@example.test", GIT_AUTHOR_DATE: daysAgo(2),
      GIT_COMMITTER_NAME: "Racing Committer", GIT_COMMITTER_EMAIL: "racing-committer@example.test", GIT_COMMITTER_DATE: daysAgo(1),
    },
  });
  return (await fixture.git(racer, ["rev-parse", "HEAD"])).trim();
}

/** Each time the data root commits a record, the racer's next commit reaches origin before the run can push. */
export async function pushRacerOnEachRecord(fixture: HistoryFixture, dataRoot: string, racer: string, commits: readonly string[]): Promise<void> {
  const pushes = commits.map((commit, index) => {
    const marker = shellPath(join(fixture.root, `raced-${index}`));
    return `if [ ! -e "${marker}" ]; then : > "${marker}"; git -C "${shellPath(racer)}" push --quiet origin "${commit}:refs/heads/main"; exit; fi`;
  });
  await fixture.writeHook(join(dataRoot, ".git"), "post-commit", ["unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_PREFIX", ...pushes].join("\n"));
}
