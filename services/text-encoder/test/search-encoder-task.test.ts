import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SEARCH_BINDING_VARIABLE, SEARCH_DIMENSIONS, SEARCH_ENCODE_PATH, SEARCH_HEALTH_PATH, SEARCH_LEASE_HEADER, SearchBindingSchema,
  SearchRefusalSchema, SearchTextsResultSchema,
} from "../src/declare-search-contracts";
import { loadSearchConfig } from "../src/load-search-config";

// Each case runs the real wrapper, which starts the real search process on the committed model: seconds, not milliseconds.
setDefaultTimeout(180_000);

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const wrapper = fileURLToPath(new URL("../src/run-search-encoder-task.ts", import.meta.url));
const vectorCaller = fileURLToPath(new URL("./search-vectors-caller.ts", import.meta.url));
const RUN_LOG_VARIABLE = "SEARCH_TASK_RUN_LOG";
const { [SEARCH_BINDING_VARIABLE]: _inherited, ...cleanEnvironment } = process.env;

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function freePort() {
  const probe = Bun.serve({ port: 0, fetch: () => new Response("") });
  const port = probe.port;
  await probe.stop(true);
  if (port === undefined) throw new Error("The system did not give a free port");
  return port;
}

// A checkout of its own: the committed config with a free port for the search encoder, and either a copy of the
// committed model files or an asset directory that does not exist. The wrapper reads its root from its working directory.
async function makeRoot(assets: "committed" | "absent") {
  const root = await mkdtemp(join(tmpdir(), "search-task-"));
  roots.push(root);
  const read = async (path: string) => JSON.parse(await readFile(join(repository, path), "utf8"));
  const write = async (path: string, value: unknown) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), typeof value === "string" ? value : JSON.stringify(value));
  };
  const listeners = await read("config/hono-server.json");
  listeners.listeners["search-encoder"].port = await freePort();
  await write("config/hono-server.json", listeners);
  await write("config/text-encoder/search-settings.json", await readFile(join(repository, "config/text-encoder/search-settings.json"), "utf8"));
  const committed = await read("config/idhazh.json");
  const encoding = committed.classification_encoding as { asset_directory: string; model_digests: Record<string, string> };
  if (assets === "committed") {
    // The digest map names every file the process reads.
    for (const file of Object.keys(encoding.model_digests)) {
      await mkdir(dirname(join(root, encoding.asset_directory, file)), { recursive: true });
      await copyFile(join(repository, encoding.asset_directory, file), join(root, encoding.asset_directory, file));
    }
  } else {
    encoding.asset_directory = "frontend/static/absent";
  }
  await write("config/idhazh.json", committed);
  return { root, port: listeners.listeners["search-encoder"].port as number, runLog: join(root, "runs.log") };
}
type Layout = Awaited<ReturnType<typeof makeRoot>>;

type Event = { type: string; data: { phase?: string; code?: string } };
// A string is a Bun script run as the command; an array is the command itself.
function startWrapper(layout: Layout, command: string | string[], options: { allow?: boolean; environment?: Record<string, string> } = {}) {
  const child = Bun.spawn([
    process.execPath, "run", wrapper, ...(options.allow ? ["--allow-unencoded"] : ["--"]), "--",
    ...(typeof command === "string" ? [process.execPath, "-e", command] : command),
  ], {
    cwd: layout.root, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    env: { ...cleanEnvironment, [RUN_LOG_VARIABLE]: layout.runLog, ...options.environment },
  });
  const finished = (async () => {
    const [stdout, stderr, exit] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    // Every line of the shared stderr stream is one structured event.
    const events = stderr.split("\n").filter(line => line.trim() !== "").map(line => {
      try { return JSON.parse(line) as Event; } catch { throw new Error(`stderr line is not a structured event: ${line}`); }
    });
    const lifecycle = (phase: string) =>
      events.filter(event => event.type === "search-encoder.lifecycle" && event.data.phase === phase);
    return { exit, stdout, stderr, events, lifecycle, runs: await readFile(layout.runLog, "utf8").catch(() => "") };
  })();
  return { child, finished };
}
const runWrapper = (...args: Parameters<typeof startWrapper>) => startWrapper(...args).finished;

async function waitForRunLog(layout: Layout, text: string) {
  const deadline = performance.now() + 120_000;
  while (!(await readFile(layout.runLog, "utf8").catch(() => "")).includes(text)) {
    if (performance.now() > deadline) throw new Error(`The command never wrote ${JSON.stringify(text)}`);
    await Bun.sleep(50);
  }
}

const script = (...lines: string[]) => [
  'import { appendFileSync, readFileSync } from "node:fs";',
  `appendFileSync(process.env.${RUN_LOG_VARIABLE}, "ran\\n");`,
  ...lines,
].join("\n");
// What a caller does with the binding: the address comes from the committed listener map, never from the binding.
const connect = [
  `const binding = JSON.parse(process.env[${JSON.stringify(SEARCH_BINDING_VARIABLE)}]);`,
  'const { hostname, port } = JSON.parse(readFileSync("config/hono-server.json", "utf8")).listeners["search-encoder"];',
  'const base = "http://" + hostname + ":" + port;',
  `const lease = { [${JSON.stringify(SEARCH_LEASE_HEADER)}]: binding.lease };`,
];
const unencoded = script(
  `console.log(JSON.stringify({ bound: process.env[${JSON.stringify(SEARCH_BINDING_VARIABLE)}] !== undefined }));`,
  "process.exitCode = 3;",
);
const failed = (run: Awaited<ReturnType<typeof runWrapper>>) => run.lifecycle("failed").map(event => event.data.code);

test("a command under the wrapper sees the binding, reaches the process only with its lease, and the wrapper returns its exit code", async () => {
  const layout = await makeRoot("committed");
  const run = await runWrapper(layout, script(
    ...connect,
    'const body = JSON.stringify({ texts: ["Solar capacity rose to a record."], max_tokens: binding.limits.max_tokens });',
    `const post = headers => fetch(base + ${JSON.stringify(SEARCH_ENCODE_PATH)}, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });`,
    "const leased = await post(lease);",
    "const unleased = await post({});",
    "console.log(JSON.stringify({ binding, leased: { status: leased.status, body: await leased.json() }, unleased: { status: unleased.status, body: await unleased.json() } }));",
    "process.exitCode = 7;",
  ));
  expect(run.exit).toBe(7);
  expect(run.runs).toBe("ran\n");
  const seen = JSON.parse(run.stdout) as {
    binding: unknown; leased: { status: number; body: unknown }; unleased: { status: number; body: unknown };
  };
  // The binding contract is strict, so it carries no origin; the limits and identity are the committed ones.
  const binding = SearchBindingSchema.parse(seen.binding);
  const committed = await loadSearchConfig({ root: repository });
  expect(binding.limits.max_tokens).toBe(committed.model.capacity);
  expect(binding.encoder.weights_sha256).toBe(committed.model.weightsSha256);
  expect(seen.leased.status).toBe(200);
  const answered = SearchTextsResultSchema.parse(seen.leased.body);
  expect(answered.encoder).toEqual(binding.encoder);
  expect(answered.results[0]).toMatchObject({ status: "encoded" });
  expect(seen.unleased.status).toBe(403);
  expect(SearchRefusalSchema.parse(seen.unleased.body).code).toBe("LEASE_FORBIDDEN");

  // The process stopped cleanly with the command, and nothing recorded a failure or the lease.
  expect(run.lifecycle("started")).toHaveLength(1);
  expect(run.lifecycle("ready")).toHaveLength(1);
  expect(run.lifecycle("stopped")).toHaveLength(1);
  expect(failed(run)).toEqual([]);
  expect(run.stderr).not.toContain(binding.lease);
  const evidence = JSON.parse(await readFile(join(layout.root, "backend/var/search-encoder/hono-server-search-encoder.json"), "utf8"));
  expect(evidence).toMatchObject({ startup: "ready", shutdown: "stopped", exit_code: 0, error_code: null });
  await expect(fetch(`http://127.0.0.1:${layout.port}${SEARCH_HEALTH_PATH}`, { signal: AbortSignal.timeout(2000) })).rejects.toThrow();
});

test("the native client obtains vectors from the owned encoder, cuts a text past the cap, reports a skipped text as unavailable and refuses a different committed identity", async () => {
  const run = await runWrapper(await makeRoot("committed"), [process.execPath, vectorCaller]);
  expect(run.exit).toBe(0);
  expect(JSON.parse(run.stdout)).toEqual({
    count: 1, width: SEARCH_DIMENSIONS, identityRefused: true, skippedReported: true, cutWidth: SEARCH_DIMENSIONS, cancelled: true,
  });
  expect(failed(run)).toEqual([]);
});

test("with --allow-unencoded a process that cannot start runs the command once, without the binding, and writes one failure event", async () => {
  const run = await runWrapper(await makeRoot("absent"), unencoded, { allow: true });
  expect(run.exit).toBe(3);
  expect(run.runs).toBe("ran\n");
  expect(JSON.parse(run.stdout)).toEqual({ bound: false });
  expect(failed(run)).toEqual(["STARTUP_FAILED"]);
  // No process was started to fail.
  expect(run.lifecycle("started")).toEqual([]);
});

test("without --allow-unencoded a process that cannot start fails the run and the command never runs", async () => {
  const run = await runWrapper(await makeRoot("absent"), unencoded);
  expect(run.exit).toBe(1);
  expect(run.runs).toBe("");
  expect(failed(run)).toEqual(["STARTUP_FAILED"]);
});

// The command ends the process that serves it, then waits until the listener is gone.
const loseEncoder = [
  ...connect,
  `const health = base + ${JSON.stringify(SEARCH_HEALTH_PATH)};`,
  "const { pid } = await (await fetch(health, { headers: lease })).json();",
  'process.kill(pid, "SIGKILL");',
  "for (let attempt = 0; attempt < 200 && await fetch(health, { headers: lease, signal: AbortSignal.timeout(1000) }).then(() => true, () => false); attempt++) await Bun.sleep(50);",
];

test("with --allow-unencoded a command that already ran is never run again when the process is lost, and its exit code is the result", async () => {
  const run = await runWrapper(await makeRoot("committed"), script(
    ...loseEncoder,
    // The process stays lost for a while before the command ends: a wrapper that stopped its command on the loss would have done so by now.
    "await Bun.sleep(2000);",
    'appendFileSync(process.env.' + RUN_LOG_VARIABLE + ', "finished\\n");', "process.exitCode = 3;",
  ), { allow: true });
  expect(run.exit).toBe(3);
  expect(run.runs).toBe("ran\nfinished\n");
  expect(failed(run)).toEqual(["TASK_FAILED"]);
});

test("without --allow-unencoded losing the process stops the command and fails the run", async () => {
  const run = await runWrapper(await makeRoot("committed"), script(
    ...loseEncoder,
    // A command that was left alone would finish after this wait.
    "await Bun.sleep(60_000);",
    'appendFileSync(process.env.' + RUN_LOG_VARIABLE + ', "finished\\n");',
  ));
  expect(run.exit).toBe(1);
  expect(run.runs).toBe("ran\n");
  expect(failed(run)).toEqual(["TASK_FAILED"]);
});

test("a caller that already carries a binding is refused, with or without --allow-unencoded", async () => {
  const layout = await makeRoot("committed");
  for (const allow of [false, true]) {
    const run = await runWrapper(layout, unencoded, { allow, environment: { [SEARCH_BINDING_VARIABLE]: "{}" } });
    expect(run.exit).toBe(1);
    expect(run.runs).toBe("");
    expect(failed(run)).toEqual(["TASK_FAILED"]);
    expect(run.lifecycle("started")).toEqual([]);
  }
});

test("a command that cannot be started is one task failure: the process is stopped and the command is not tried unencoded", async () => {
  const layout = await makeRoot("committed");
  const run = await runWrapper(layout, [join(layout.root, "no-such-command")], { allow: true });
  expect(run.exit).toBe(1);
  expect(failed(run)).toEqual(["TASK_FAILED"]);
  expect(run.lifecycle("stopped")).toHaveLength(1);
});

// A signal reaches a handler only on POSIX: on Windows kill() ends the process without running one.
const whereSignalsRun = process.platform === "win32" ? test.skip : test;
for (const [assets, where] of [["committed", "under the process"], ["absent", "without it"]] as const) {
  whereSignalsRun(`interrupting the wrapper while its command runs ${where} stops the command first and returns 130`, async () => {
    const layout = await makeRoot(assets);
    const running = startWrapper(layout, script(
      `process.on("SIGTERM", () => { appendFileSync(process.env.${RUN_LOG_VARIABLE}, "terminated\\n"); process.exit(0); });`,
      `appendFileSync(process.env.${RUN_LOG_VARIABLE}, "ready\\n");`,
      "await Bun.sleep(60_000);",
    ), { allow: true });
    await waitForRunLog(layout, "ready");
    running.child.kill("SIGINT");
    const run = await running.finished;
    // The command exits 0 on its stop signal: the wrapper still reports the interruption, and never runs the command again.
    expect(run.exit).toBe(130);
    expect(run.runs).toBe("ran\nready\nterminated\n");
    // An interruption is not a failure; only the start that failed before it is recorded.
    expect(failed(run)).toEqual(assets === "absent" ? ["STARTUP_FAILED"] : []);
    expect(run.lifecycle("stopped")).toHaveLength(assets === "absent" ? 0 : 1);
  });
}