/** Deliver downloaded Council artifacts to a fresh, file-only Git origin. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import type { LedgerRegistration, LedgerRowContract } from "@idhazh/ledger-file-writer";
import { COUNCIL_DIRECTORY } from "@idhazh/serve-pipeline-apis/council-files";
import { expect } from "bun:test";
import { councilInvocation } from "../src/council-invocation";
import { collectorEventFile } from "../src/council-report-slots";
import { readCouncilEvents } from "../src/read-council-report-events";
import { command, git, ROOT } from "./prepare-council-oracle";

export async function collectOnSeparateOrigin(input: {
  root: string; env: NodeJS.ProcessEnv; expected: number; machine?: boolean;
}) {
  const { root, env, expected } = input;
  const { run_id, attempt, git_sha } = councilInvocation(env);
  const origin = git(root, "remote", "get-url", "origin");
  const isolated = await mkdtemp(join(dirname(root), "collector-origin-"));
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", isolated);
  git(root, "push", "--quiet", isolated, `${git_sha}:refs/heads/main`);
  const configPath = join(root, "config", "hono-server.json");
  const configBytes = await readFile(configPath);
  const config = JSON.parse(configBytes.toString("utf8"));
  const held = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  config.listeners.delivery.port = held.port;
  await held.stop(true);
  const council = join(root, COUNCIL_DIRECTORY);
  const run = join(council, "runs", run_id, String(attempt));
  git(root, "remote", "set-url", "origin", isolated);
  try {
    await writeFile(configPath, JSON.stringify(config));
    // Re-import downloaded work into a clean invocation, including its canonical events.
    for (const path of [run, join(council, "trials", run_id, String(attempt)), join(council, "events"),
      join(council, "publication"), join(council, "outgoing", "collector")]) await rm(path, { force: true, recursive: true });
    const collector = ["bun", "run", "--no-install", join(ROOT, "tools", "council-caller", "src", "collect-council-results.ts")];
    const args = input.machine ? [
      "bun", "run", "--no-install", join(ROOT, "tools", "council-caller", "src", "run-council-machine-task.ts"), "run", "--", ...collector,
    ] : collector;
    command(root, { ...env, COUNCIL_EVENT_FILE: collectorEventFile }, args, expected);
    const revision = git(root, "--git-dir", isolated, "rev-parse", "main");
    const paths = git(root, "--git-dir", isolated, "diff", "--name-only", git_sha, revision).split(/\r?\n/).filter(Boolean);
    const remoteBytes = (path: string) => command(root, env,
      ["git", "--git-dir", isolated, "show", `${revision}:${path}`]).stdout;
    for (const path of paths) {
      expect(path).toStartWith("state/raw/");
      expect(remoteBytes(path)).toEqual(await readFile(join(run, "settlement", path)));
    }
    const events = readCouncilEvents(await readFile(join(root, collectorEventFile)), run_id);
    expect(events.at(-1)).toMatchObject({ event: "program-finished", program: "publish", code: expected });
    return { revision, paths, events, remoteBytes };
  } finally {
    git(root, "remote", "set-url", "origin", origin);
    await writeFile(configPath, configBytes);
  }
}

export function readLandedLedger<T extends object>(
  collection: Awaited<ReturnType<typeof collectOnSeparateOrigin>>, registration: LedgerRegistration, date: string,
  contract: LedgerRowContract<T>,
) {
  const day = `state/raw/${registration.prefix.join("/")}/${date.replaceAll("-", "/")}/`;
  const paths = collection.paths.filter(path => path.startsWith(day));
  expect(paths).toHaveLength(1);
  const path = paths[0]!;
  return verifyPrivateRawFile(collection.remoteBytes(path), basename(path, ".parquet"), registration, date, contract);
}
