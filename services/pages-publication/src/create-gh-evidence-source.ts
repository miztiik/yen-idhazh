/** How does GitHub answer the publication evidence reads through `gh api`? */
import { z } from "zod";
import { CommitShaSchema } from "@idhazh/common-contracts";
import { GITHUB_PAGE_SIZE } from "./find-ci-evidence";
import type { PublicationEvidenceSource } from "./find-ci-evidence";
import type { PagesConfig } from "./load-pages-config";

/** One finished `gh` call. A test hands in recorded replies here, so the adapter runs as it ships. */
export type GhRun = (args: readonly string[]) => Promise<Readonly<{
  code: number; stdout: string; stderr: string; timedOut: boolean;
}>>;

export class GithubEvidenceError extends Error {
  constructor(
    readonly code: "PAGES_GITHUB_UNAVAILABLE" | "PAGES_GITHUB_ANSWER_INVALID",
    readonly httpStatus: number | null = null,
  ) {
    super(code);
    this.name = "GithubEvidenceError";
  }
}

const RunsSchema = z.array(z.strictObject({
  id: z.int().positive(), run_number: z.int().positive(), head_sha: CommitShaSchema,
  status: z.string(), conclusion: z.string().nullable(), event: z.string(),
}));
const JobsSchema = z.array(z.strictObject({ name: z.string(), conclusion: z.string().nullable() }));
const DeploymentsSchema = z.array(z.strictObject({ id: z.int().positive(), sha: CommitShaSchema, ref: z.string() }));
const StatusesSchema = z.array(z.strictObject({ state: z.string() }));

export function createGhRunner(options: { timeoutMs: number; signal?: AbortSignal }): GhRun {
  return async args => {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const child = Bun.spawn(["gh", ...args], {
      stdin: "ignore", stdout: "pipe", stderr: "pipe",
      signal: options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]),
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    return { code, stdout, stderr, timedOut: timeout.aborted };
  };
}

export function createGhEvidenceSource(input: {
  run: GhRun; repository: string; settings: PagesConfig["ci_evidence"];
}): PublicationEvidenceSource {
  const base = `repos/${input.repository}`;
  async function read<Schema extends z.ZodType>(
    endpoint: string, fields: Readonly<Record<string, string>>, projection: string, schema: Schema,
  ): Promise<z.infer<Schema>> {
    const done = await input.run([
      "api", `${base}/${endpoint}`, "--method", "GET",
      ...Object.entries(fields).flatMap(([name, value]) => ["-f", `${name}=${value}`]),
      "--jq", projection,
    ]);
    if (done.timedOut || done.code !== 0) {
      // `gh` names the status as "(HTTP 404)"; nothing else it says is retained.
      const status = /\(HTTP (\d{3})\)/.exec(done.stderr)?.[1];
      throw new GithubEvidenceError("PAGES_GITHUB_UNAVAILABLE", status === undefined ? null : Number(status));
    }
    let value: unknown;
    try { value = JSON.parse(done.stdout); }
    catch { throw new GithubEvidenceError("PAGES_GITHUB_ANSWER_INVALID"); }
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new GithubEvidenceError("PAGES_GITHUB_ANSWER_INVALID");
    return parsed.data;
  }
  return {
    async listCiRuns({ branch, event, successfulOnly, limit }) {
      const runs = await read(
        `actions/workflows/${input.settings.workflow_file}/runs`,
        { branch, event, per_page: String(limit), ...(successfulOnly ? { status: "success" } : {}) },
        "[.workflow_runs[] | {id, run_number, head_sha, status, conclusion, event}]",
        RunsSchema,
      );
      if (runs.some(run => run.event !== event)) throw new GithubEvidenceError("PAGES_GITHUB_ANSWER_INVALID");
      return runs;
    },
    async readGateConclusion(runId) {
      const jobs = await read(
        `actions/runs/${runId}/jobs`, { per_page: String(GITHUB_PAGE_SIZE) },
        "[.jobs[] | {name, conclusion}]", JobsSchema,
      );
      const gates = jobs.filter(job => job.name === input.settings.gates_job);
      return gates.length === 1 ? gates[0]!.conclusion ?? "pending" : "missing";
    },
    listDeployments: () => read(
      "deployments", { environment: input.settings.deployment_environment, per_page: String(GITHUB_PAGE_SIZE) },
      "[.[] | {id, sha, ref}]", DeploymentsSchema,
    ),
    async hasSucceeded(deploymentId) {
      const statuses = await read(
        `deployments/${deploymentId}/statuses`, { per_page: String(GITHUB_PAGE_SIZE) },
        "[.[] | {state}]", StatusesSchema,
      );
      return statuses.some(status => status.state === "success");
    },
  };
}
