/** How do the history tests drive one run of the rewrite, and how do they read the history it leaves? */
import { HistoryPolicySchema } from "@idhazh/common-contracts";
import type { HistoryPolicy } from "@idhazh/common-contracts";
import type { MainHistorySquashResult } from "../src/declare-main-history-squash-result";
import { recordSquashCheckpoint } from "../src/record-squash-checkpoint";
import { squashMainHistory } from "../src/squash-main-history";
import type { MainHistorySquashProgress, MainHistorySquashRequest, RecordRunContext, WrittenPaths } from "../src/squash-main-history";
import { buildDeclaration } from "./build-gardener-config";
import { HISTORY_NOW_MS, HISTORY_TODAY } from "./build-history-repository";
import type { HistoryFixture } from "./build-history-repository";

/** The squash's declaration, keeping 60 days, live, three pushes and no wait between them, with some keys changed. */
export function declareHistory(changes: Record<string, unknown> = {}): HistoryPolicy {
  return HistoryPolicySchema.parse(buildDeclaration("history", "active", {
    window: { unit: "days", value: 60 }, push_attempts: 3, push_retry_delay_seconds: 0, ...changes,
  }));
}

export type RunOptions = {
  readonly policy?: Record<string, unknown>;
  readonly today?: string;
  readonly recordRun?: (context: RecordRunContext) => Promise<WrittenPaths>;
  readonly recordRow?: MainHistorySquashRequest["recordRow"];
  readonly repo?: string;
  // Collects git's words as they arrive, for a run that throws and so returns no `Run` to read them from.
  readonly diagnostics?: string[];
  readonly signal?: AbortSignal;
};

export type Run = {
  readonly result: MainHistorySquashResult;
  readonly events: readonly MainHistorySquashProgress[];
  // What git said, in the order it said it: the words the step log would carry.
  readonly diagnostics: readonly string[];
  // The contexts the recorder was handed, one for each pass.
  readonly recorded: readonly RecordRunContext[];
};

/** One run of the rewrite in `checkout`, with the clock pinned and git kept off the machine's configuration. */
export async function runHistory(fixture: HistoryFixture, checkout: string, options: RunOptions = {}): Promise<Run> {
  const events: MainHistorySquashProgress[] = [];
  const diagnostics: string[] = options.diagnostics ?? [];
  const recorded: RecordRunContext[] = [];
  const result = await squashMainHistory({
    repo: options.repo ?? checkout,
    policy: declareHistory(options.policy),
    today: options.today ?? HISTORY_TODAY,
    recordRun: options.recordRun ?? (async context => {
      recorded.push(context);
      return recordSquashCheckpoint(context);
    }),
    ...(options.recordRow === undefined ? {} : { recordRow: options.recordRow }),
    now: () => HISTORY_NOW_MS,
    report: event => void events.push(event),
    gitEnvironment: fixture.isolation,
    writeGitDiagnostic: text => void diagnostics.push(text),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  return { result, events, diagnostics, recorded };
}

export type CommitDescription = {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly tree: string;
  readonly author: string;
  readonly authored: string;
  readonly committer: string;
  readonly committed: string;
  readonly subject: string;
};

/** Every commit of main along first parents, oldest first, with the fields a rewrite must keep or must change. */
export async function describeMain(fixture: HistoryFixture, repoArgs: readonly string[]): Promise<readonly CommitDescription[]> {
  const format = "--format=%H|%P|%T|%an <%ae>|%aI|%cn <%ce>|%cI|%s";
  const text = await fixture.git(fixture.root, [...repoArgs, "log", "--first-parent", "--reverse", format, "main"]);
  return text.split("\n").filter(Boolean).map(line => {
    const [sha, parents, tree, author, authored, committer, committed, ...subject] = line.split("|");
    return {
      sha: sha!, parents: parents!.split(" ").filter(Boolean), tree: tree!, author: author!, authored: authored!,
      committer: committer!, committed: committed!, subject: subject.join("|"),
    };
  });
}

export const onOrigin = (fixture: HistoryFixture): readonly string[] => ["--git-dir", fixture.origin];
export const inCheckout = (checkout: string): readonly string[] => ["-C", checkout];

/** Run `work` with these variables set in the process, as a runner or a hook would leave them, and put the process back as it was. */
export async function withProcessEnvironment<Result>(variables: Readonly<Record<string, string>>, work: () => Promise<Result>): Promise<Result> {
  const previous = Object.entries(variables).map(([name]) => [name, process.env[name]] as const);
  Object.assign(process.env, variables);
  try {
    return await work();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
