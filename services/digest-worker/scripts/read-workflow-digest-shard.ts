/** Bind a planner selection to the Actions checkout and authoritative matrix. */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { CommitShaSchema, DateStampSchema, readDigestSelection, WriterIdentitySchema } from "@idhazh/common-contracts";
import {
  DigestArtifactReferenceSchema, DigestSelectionEvidenceSchema, SELECTION_EVIDENCE_FILE,
} from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { z } from "zod";
import { decodeDigestWorkSelection } from "../src/read-digest-work-selection";

const exec = promisify(execFile);
const PositiveDecimal = z.string().regex(/^[1-9][0-9]*$/u);
const IntegerText = z.string().regex(/^(0|[1-9][0-9]*)$/u).transform(Number).pipe(z.int().safe().nonnegative());
export const WorkControlsSchema = z.strictObject({
  date: DateStampSchema,
  dispatchCount: IntegerText.pipe(z.int().positive()),
  shard: IntegerText,
  faithfulness: z.enum(["true", "false"]).transform(value => value === "true"),
});

export const WorkActionsSchema = z.object({
  GITHUB_RUN_ID: PositiveDecimal,
  GITHUB_RUN_ATTEMPT: IntegerText.pipe(z.int().positive()),
  GITHUB_SHA: CommitShaSchema,
});

export async function readWorkflowDigestShard(input: {
  root: string;
  selectedArticlesPath: string;
  controls: unknown;
  actions: NodeJS.ProcessEnv;
  signal: AbortSignal;
}) {
  const controls = WorkControlsSchema.parse(input.controls);
  const actions = WorkActionsSchema.parse(input.actions);
  if (controls.shard >= controls.dispatchCount) throw new Error("Work shard is outside the planned matrix");
  if (!isAbsolute(input.root) || !isAbsolute(input.selectedArticlesPath)) {
    throw new Error("Work requires absolute job-owned input locations");
  }
  const [root, checkout, selectionInfo] = await Promise.all([
    realpath(input.root),
    exec("git", ["rev-parse", "--show-toplevel", "--verify", "HEAD^{commit}"], {
      cwd: input.root, signal: input.signal, windowsHide: true,
      env: { ...input.actions, GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1" },
    }),
    lstat(input.selectedArticlesPath),
  ]);
  const [top, revision] = checkout.stdout.trim().split(/\r?\n/u);
  if (!top || await realpath(top) !== root || revision !== actions.GITHUB_SHA) {
    throw new Error("Work checkout differs from the Actions revision");
  }
  if (!selectionInfo.isFile() || selectionInfo.isSymbolicLink()) {
    throw new Error("Work selection is not a regular file");
  }
  const raw = await readFile(input.selectedArticlesPath, { signal: input.signal });
  const writer = WriterIdentitySchema.parse({
    run_id: `${controls.date}-${actions.GITHUB_RUN_ID}`, attempt: actions.GITHUB_RUN_ATTEMPT,
    pipeline_name: "digest", task_name: "work", shard: controls.shard, job: "work",
    producer: "services.digest_worker", git_sha: actions.GITHUB_SHA,
  });
  const plan = input.actions.WORK_PLAN_REFERENCE === undefined ? undefined : DigestSelectionEvidenceSchema.parse(
    JSON.parse(await readFile(join(dirname(input.selectedArticlesPath), SELECTION_EVIDENCE_FILE), "utf8")),
  );
  if (plan !== undefined) {
    const ref = DigestArtifactReferenceSchema.parse(JSON.parse(input.actions.WORK_PLAN_REFERENCE!));
    if (plan.writer.run_id !== `${controls.date}-${ref.run_id}` || plan.writer.attempt !== ref.attempt
      || plan.controls.faithfulness !== controls.faithfulness || ref.run_id === actions.GITHUB_RUN_ID) {
      throw new Error("Work controls or execution differ from the selected Plan");
    }
  }
  const selection = plan === undefined
    ? readDigestSelection(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)), controls.dispatchCount)
    : decodeDigestWorkSelection(raw, { ...controls, writer, plan });
  if (selection.date !== controls.date || (plan === undefined && (
    selection.run_id !== writer.run_id || selection.attempt !== writer.attempt || selection.producer_sha !== writer.git_sha
  ))) {
    throw new Error("Work selection differs from the Actions run, attempt, day or revision");
  }
  return {
    ...controls, root, writer, selection, plan, selectedArticlesPath: resolve(input.selectedArticlesPath),
    hasItems: selection.articles.some(article => article.worker_assignment === controls.shard),
    selectionHash: createHash("sha256").update(raw).digest("hex"),
  };
}
