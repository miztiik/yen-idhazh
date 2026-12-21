/** Does a real local Publisher keep its command and evidence when an HTTP client leaves? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { superviseHttpChild } from "@idhazh/serve-pipeline-apis/supervise-child";
import { DATE, selectedArticle, selection, shard, workerPayloads } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { capturePublisherFailure } from "../src/capture-publisher-failure";
import {
  DIGEST_PUBLISH_HEALTH_PATH, DIGEST_PUBLISH_PATH, DIGEST_PUBLISH_SCHEMA_PATH,
  PUBLISHER_LEASE_BYTES, PUBLISHER_LEASE_HEADER, PublisherHealthSchema, PublishDigestRefusalSchema,
} from "../src/declare-publisher-contracts";
import { PublisherListenerStartupSchema, readPublisherApiIdentity } from "../src/read-publisher-startup";
import { readPublisherReply } from "../src/record-publisher-reply";

const workspace = "backend/var/assemble-test";
const directory = `${workspace}/attempt-test`;
const configNames = ["hono-server.json", "digest-publisher.json", "digest-publisher-intake.json", "push-retry.json"];

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("only the leased owner admits a command; a disconnected request does not erase its real refusal", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "digest-publisher-listener-")));
  const root = join(temp, "clone");
  const originGit = join(temp, "origin.git");
  const serverEntry = fileURLToPath(new URL("../src/serve-digest-publisher.ts", import.meta.url));
  try {
    git(temp, "init", "--bare", originGit);
    git(temp, "init", "-b", "main", root);
    git(root, "config", "user.name", "Test");
    git(root, "config", "user.email", "test@example.invalid");
    git(root, "remote", "add", "origin", originGit);
    await Promise.all([
      mkdir(join(root, directory), { recursive: true }),
      mkdir(join(root, workspace, "selection"), { recursive: true }),
      mkdir(join(root, workspace, "workers", "items-0"), { recursive: true }),
      mkdir(join(root, "config")),
    ]);
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = probe.port;
    await probe.stop(true);
    for (const name of configNames) {
      let data = await Bun.file(new URL(`../../../config/${name}`, import.meta.url)).text();
      if (name === "hono-server.json") {
        const config = JSON.parse(data);
        config.listeners["digest-publisher"].port = port;
        config.listeners["digest-publisher"].supervision.readiness_timeout_ms = 120_000;
        data = JSON.stringify(config);
      }
      await writeFile(join(root, "config", name), data);
    }
    git(root, "add", ...configNames.map(name => `config/${name}`));
    git(root, "commit", "-m", "Publisher runtime");
    const revision = git(root, "rev-parse", "HEAD");
    git(root, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const run = { run_id: "17", attempt: 1, started_at: new Date().toISOString(), context: createRootContext() };
    const article = selectedArticle(1);
    const selectionPath = `${workspace}/selection/selected-articles.json`;
    await writeFile(join(root, selectionPath), JSON.stringify({
      ...selection([article]), run_id: `${DATE}-${run.run_id}`, producer_sha: revision,
    }));
    for (const member of shard(0, workerPayloads(article)).members) {
      // Corrupt a real handoff, not the operation: its admission must reject these bytes.
      await writeFile(join(root, workspace, "workers", "items-0", member.name),
        member.name.endsWith(".summary.json") ? "{" : member.bytes);
    }
    const server = await loadHonoSettings(root, "digest-publisher");
    const lease = randomBytes(PUBLISHER_LEASE_BYTES).toString("hex");
    const startup = PublisherListenerStartupSchema.parse({
      group: "digest-publisher", revision, server, nonce: randomUUID(), lease, run, workspace, directory,
      job: "assemble", runner: "local", writesAllowed: true,
      current: { selectionPath, artifactRoot: `${workspace}/workers`, dispatchCount: 2 },
    });
    const failure = capturePublisherFailure();
    const command = JSON.stringify({ source: "current", mode: "publish" });
    let stopped: number | undefined;
    await superviseHttpChild({
      root, startup, serverEntry, failure, kind: "TYPESCRIPT_API",
      supervision: server.supervision, maxControlBytes: 32_768,
      diagnostics: () => {},
      observe(event) { if (event.phase === "stopped") stopped = event.exit_code; },
      ready(message, pid, signal) {
        return readApiReadiness({
          message, signal, server, kind: "TYPESCRIPT_API", failure, context: run.context,
          expected: readPublisherApiIdentity(startup, pid),
        });
      },
      async request(origin, signal, identity) {
        const leaseHeaders = { ...writeTraceContext(run.context), [PUBLISHER_LEASE_HEADER]: lease };
        const post = (headers: Record<string, string>, body = command, callSignal = signal) => fetch(
          new URL(DIGEST_PUBLISH_PATH, origin), {
            method: "POST", body, headers: { "Content-Type": "application/json", ...headers }, signal: callSignal,
          },
        );
        const health = async () => PublisherHealthSchema.parse(await (await fetch(
          new URL(DIGEST_PUBLISH_HEALTH_PATH, origin), { headers: leaseHeaders, signal },
        )).json());
        expect((await post({})).status).toBe(403);
        expect((await post({ ...leaseHeaders, Origin: "http://127.0.0.1" })).status).toBe(403);
        expect((await post(leaseHeaders, JSON.stringify({
          source: "current", mode: "publish", revision,
        }))).status).toBe(422);
        expect(await health()).toMatchObject({ pid: identity.pid, command_accepted: false });
        const schema = await fetch(new URL(DIGEST_PUBLISH_SCHEMA_PATH, origin), { headers: leaseHeaders, signal });
        expect(schema.status).toBe(200);
        expect(schema.headers.get("cache-control")).toBe("no-store");
        expect(JSON.stringify(await schema.json())).not.toContain(lease);

        const call = new AbortController();
        const sent = post(leaseHeaders, command, AbortSignal.any([signal, call.signal]));
        const outcome = sent.then(async response => PublishDigestRefusalSchema.parse(await response.json()))
          .catch(error => { if (!call.signal.aborted) throw error; return undefined; });
        void outcome.catch(() => {});
        const deadline = AbortSignal.timeout(server.supervision.readiness_timeout_ms);
        while (!(await health()).command_accepted) {
          deadline.throwIfAborted();
          await Bun.sleep(10);
        }
        call.abort();
        const expected = { status: "refused", code: "INPUT" };
        const reply = await outcome;
        if (reply !== undefined) expect(reply).toMatchObject(expected);
        while (await readPublisherReply(join(root, directory), 32_768) === undefined) {
          deadline.throwIfAborted();
          await Bun.sleep(10);
        }
        expect(await readPublisherReply(join(root, directory), 32_768)).toMatchObject(expected);
        const second = await post(leaseHeaders);
        expect(second.status).toBe(409);
        expect(PublishDigestRefusalSchema.parse(await second.json())).toMatchObject(expected);
      },
    });
    expect(stopped).toBe(0);
    expect(git(temp, `--git-dir=${originGit}`, "rev-parse", "refs/heads/main")).toBe(revision);
    await expect(fetch(`http://127.0.0.1:${port}${DIGEST_PUBLISH_HEALTH_PATH}`, {
      signal: AbortSignal.timeout(server.supervision.forced_exit_timeout_ms),
    })).rejects.toBeInstanceOf(Error);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 300_000);
