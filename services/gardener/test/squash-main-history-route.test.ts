/** Is the history rewrite served to its role alone, refused before any git runs on a body or a broken declaration, and stopped before its push when its caller stops? */
import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { squashMainHistoryRoute } from "../src/answer-squash-main-history";
import { createGardenerApp } from "../src/create-gardener-app";
import {
  GARDENER_LEASE_BYTES, GARDENER_LEASE_HEADER, GARDENER_ROUTES, GARDENER_SCHEMA_VERSION, GardenerRefusalSchema,
} from "../src/declare-gardener-protocol";
import { SquashMainHistoryResultSchema } from "../src/declare-squash-main-history";
import type { RewriteOutcome } from "../src/declare-squash-main-history";
import { SQUASH_DECLARATION_FILE } from "../src/get-main-history-squash-due";
import { readGardenerServiceSettings } from "../src/read-gardener-service-settings";
import type { HistoryRewriteStartup } from "../src/read-gardener-startup";
import {
  buildHistoryRewriteStartup, makeCheckoutRoot, REPOSITORY_ROOT, removeCheckoutRoots, writeLedgerDoorConfig, writeServiceConfig,
} from "./build-gardener-service";
import { FIRST_COMMIT_FILES, HISTORY_TODAY, HistoryFixture, REAL_GIT_TIMEOUT_MS, shellPath } from "./build-history-repository";
import { declareHistory, withProcessEnvironment } from "./drive-main-history-squash";

afterAll(removeCheckoutRoots);

const settings = await readGardenerServiceSettings(REPOSITORY_ROOT);
const SHA = "0123456789abcdef0123456789abcdef01234567";
const PATH = GARDENER_ROUTES["squash-main-history"].path;

const ENDINGS: ReadonlyArray<[string, RewriteOutcome]> = [
  ["rewritten", { status: "rewritten", tip_before: SHA, tip: SHA, root: SHA, collapsed_commits: 2, pushes: 1, stale_branches: [] }],
  ["recorded-without-rewrite", { status: "recorded-without-rewrite", tip_before: SHA, tip: SHA, pushes: 1, stale_branches: ["old"] }],
  ["pushes-exhausted", { status: "pushes-exhausted", tip_read: SHA, tip_now: SHA, pushes: 3 }],
  ["dry-run", { status: "dry-run", would_collapse: null }],
  ["refused", { status: "refused", reason: "dirty-tree", pushes: 0, commit: null, error_type: null }],
  ["git-failed", { status: "git-failed", command: "push", exit_code: 1 }],
];

describe("the reply", () => {
  test.each(ENDINGS)("holds a %s ending, and is not read as a refused request", (_status, result) => {
    const reply = SquashMainHistoryResultSchema.parse({ version: GARDENER_SCHEMA_VERSION, status: "ran", result });

    expect(reply.result).toEqual(result);
    expect(GardenerRefusalSchema.safeParse(reply).success).toBe(false);
  });

  test("names only a git subcommand the rewrite runs", () => {
    const failed = { status: "git-failed", command: "gc", exit_code: 1 };

    expect(SquashMainHistoryResultSchema.safeParse({ version: GARDENER_SCHEMA_VERSION, status: "ran", result: failed }).success).toBe(false);
  });
});

/** The rewrite's process as its owner starts it in `root`, and a way to send it the one command. */
function serveRewrite(root: string, startup: HistoryRewriteStartup) {
  const lease = randomBytes(GARDENER_LEASE_BYTES).toString("hex");
  const app = createGardenerApp({ root, startup, lease, settings, routes: { "squash-main-history": squashMainHistoryRoute } });
  const origin = `http://127.0.0.1:${startup.server.port}`;
  const headers = { host: `127.0.0.1:${startup.server.port}`, [GARDENER_LEASE_HEADER]: lease };
  const send = (body: unknown, signal?: AbortSignal) => app.fetch(new Request(`${origin}${PATH}`, {
    method: "POST", body: JSON.stringify(body), headers: { ...headers, "Content-Type": "application/json" },
    ...(signal === undefined ? {} : { signal }),
  }));
  const describeRoutes = async () => await (await app.fetch(new Request(
    `${origin}${GARDENER_ROUTES["get-gardener-schema"].path}`, { headers },
  ))).json() as { paths: Record<string, unknown>; components: { schemas: Record<string, unknown> } };
  return { app, send, describeRoutes };
}

describe("the route", () => {
  // A code root and, beside it, a data root that has a git folder and no committed file.
  async function buildApp() {
    const root = await makeCheckoutRoot();
    const dataRoot = await makeCheckoutRoot();
    await mkdir(join(dataRoot, ".git"));
    return serveRewrite(root, buildHistoryRewriteStartup({ history_root: `../${basename(dataRoot)}` }));
  }

  test("is described for its own role from its contracts, and the process expects it to hold its connection", async () => {
    const { app, describeRoutes } = await buildApp();

    const schema = await describeRoutes();

    expect(Object.keys(schema.paths).sort()).toEqual([
      GARDENER_ROUTES["get-gardener-health"].path, GARDENER_ROUTES["get-gardener-schema"].path, PATH,
    ].sort());
    expect(Object.keys(schema.components.schemas).sort()).toEqual([
      "GardenerHealth", "GardenerRefusal", "SquashMainHistoryRequest", "SquashMainHistoryResult",
    ]);
    expect(app.idleTimeoutMode).toBe("per_request_opt_out");
  });

  test("refuses a body that holds anything as INPUT, before it reads the data root", async () => {
    const { send } = await buildApp();

    const answered = await send({ force: true });

    expect(answered.status).toBe(422);
    expect(await answered.json()).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "INPUT" });
  });

  test("names the file and the rule of the data root's declaration it cannot use", async () => {
    const { send } = await buildApp();

    const answered = await send({});

    expect(answered.status).toBe(422);
    expect(await answered.json()).toEqual({
      version: GARDENER_SCHEMA_VERSION, status: "refused", code: "CONFIG_REFUSED",
      declaration: { file: "config/gardener/squash-main-history.json", rule: "missing" },
    });
  });

  test("starts no push once its caller has stopped waiting", async () => {
    const fixture = await HistoryFixture.create();
    try {
      await fixture.publish([{
        subject: "the first commit", at: "2026-06-01T00:00:00Z",
        files: { ...FIRST_COMMIT_FILES, [SQUASH_DECLARATION_FILE]: JSON.stringify(declareHistory()) },
      }]);
      const root = await makeCheckoutRoot();
      await writeServiceConfig(root);
      await writeLedgerDoorConfig(root);
      const dataRoot = await makeCheckoutRoot();
      await fixture.git(fixture.root, ["clone", "--quiet", pathToFileURL(fixture.origin).href, dataRoot]);
      const committed = join(fixture.root, "committed");
      const released = join(fixture.root, "released");
      const received = join(fixture.root, "received.log");
      // The record's commit hook waits, so the caller stops after the commit and before the push.
      await fixture.writeHook(join(dataRoot, ".git"), "post-commit", `: > "${shellPath(committed)}"\nwaited=0\n`
        + `while [ ! -f "${shellPath(released)}" ] && [ "$waited" -lt 600 ]; do sleep 0.1; waited=$((waited + 1)); done`);
      await fixture.writeHook(fixture.origin, "pre-receive", `cat >> "${shellPath(received)}"`);
      const { send } = serveRewrite(root, buildHistoryRewriteStartup({ history_root: `../${basename(dataRoot)}`, today: HISTORY_TODAY }));

      await withProcessEnvironment(await fixture.quietHome(), async () => {
        const caller = new AbortController();
        const answered = Promise.resolve(send({}, caller.signal));
        let ended = false;
        const end = () => { ended = true; };
        answered.then(end, end);
        while (!ended && !(await Bun.file(committed).exists())) await Bun.sleep(25);
        caller.abort();
        await writeFile(released, "");
        const reply = await answered;

        expect(reply.status).toBe(503);
        expect(await reply.json()).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "CANCELLED" });
      });
      expect(await fixture.git(dataRoot, ["log", "-1", "--format=%s"])).toBe(`squash-main-history: record ${HISTORY_TODAY}\n`);
      expect(await Bun.file(received).exists()).toBe(false);
      expect(await fixture.onOrigin(["rev-parse", "main"])).toBe(`${fixture.shas.get("the first commit")}\n`);
    } finally {
      await fixture.close();
    }
  }, REAL_GIT_TIMEOUT_MS);
});
