/** Exercise native responses, exact listener ownership and parent-bound cleanup. */
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { verifyPresetFlagAliases } from "../src/build-native-model-command";
import { withOwnedNativeModel } from "../src/own-native-model";
import { readNativeModel, readNativeServingCounters, requireNativeModelIdentity } from "../src/read-native-model";

const repo = resolve(import.meta.dir, "../../..");
const counters = await readFile(join(repo, "tests", "fixtures", "runtime", "2026-08-26-5-shard-0.prom"), "utf8");
const signal = new AbortController().signal;
const host = "127.0.0.1";
const alias = "selected-model";
const weights = join(tmpdir(), "selected-model.gguf");
const onLinux = test.skipIf(process.platform !== "linux");

test("wrapped native help does not block launch, and additional owned aliases stay refused", async () => {
  const help = await readFile(join(import.meta.dir, "llama-b12359-server-help.txt"), "utf8");
  const preset = { id: alias, server: { "--threads": 2 }, companion_files: [] };
  expect(() => verifyPresetFlagAliases(preset, help)).not.toThrow();
  const otherMode = `${help}\n --hf-repo, --fetch-weights SOURCE\n --fetch-weights, -fw SOURCE\n`;
  expect(() => verifyPresetFlagAliases({ ...preset, server: { "-fw": "another-source" } }, otherMode))
    .toThrow("Preset overrides a launch field");
  expect(() => verifyPresetFlagAliases({ ...preset, server: { "-t": 2, "--threads": 2 } }, help))
    .toThrow("conflicting names");
});

test("only complete native token/time pairs and a positive context peak become serving readings", () => {
  expect(readNativeServingCounters(counters)).toEqual({
    "llamacpp:prompt_tokens_total": 30538, "llamacpp:prompt_seconds_total": 2795.15,
    "llamacpp:tokens_predicted_total": 8684, "llamacpp:tokens_predicted_seconds_total": 1696.61,
    "llamacpp:n_tokens_max": 4691,
  });
  expect(readNativeServingCounters([
    counters, "llamacpp:prompt_seconds_total 2795.15", "llamacpp:n_tokens_max 1.5",
  ].join("\n"))).toEqual({
    "llamacpp:prompt_tokens_total": null, "llamacpp:prompt_seconds_total": null,
    "llamacpp:tokens_predicted_total": 8684, "llamacpp:tokens_predicted_seconds_total": 1696.61, "llamacpp:n_tokens_max": null,
  });
  expect(readNativeServingCounters("llamacpp:prompt_tokens_total 42\nllamacpp:n_tokens_max 0\n")).toBeNull();
  expect(readNativeServingCounters("llamacpp:prompt_tokens_total 9007199254740991.1\nllamacpp:prompt_seconds_total 2\n"))
    .toBeNull();
  expect(() => requireNativeModelIdentity(JSON.stringify({ model_path: weights, model_alias: "foreign" }), weights, alias))
    .toThrow("does not identify");
});

function originAt(port: number) { return { host, port, url: `http://${host}:${port}` } as const; }

async function availableOrigin() {
  const probe = Bun.serve({ hostname: host, port: 0, fetch: () => new Response(null, { status: 503 }) });
  try { return originAt(probe.port!); }
  finally { await probe.stop(true); }
}

const fixture = `
  const [port, weights, alias, counters, shutdown] = Bun.argv.slice(1);
  const server = Bun.serve({ hostname: "127.0.0.1", port: Number(port), fetch(request) {
    switch (new URL(request.url).pathname) {
      case "/health": return Response.json({ status: "ok" });
      case "/props": return Response.json({ model_path: weights, model_alias: alias });
      case "/metrics": return new Response(counters);
      case "/exit": setTimeout(() => process.exit(17), 10); return new Response(null);
      default: return new Response(null, { status: 404 });
    }
  } });
  process.on("SIGTERM", () => {
    if (shutdown === "ignore") return;
    server.stop(true);
    process.exit(0);
  });
`;

function launch(origin: ReturnType<typeof originAt>, reportedAlias = alias, shutdown = "stop") {
  const command: [string, ...string[]] = [
    process.execPath, "-e", fixture, String(origin.port), weights, reportedAlias, counters, shutdown,
  ];
  return { task: "Council", command, origin, weights, alias, preambleMs: 4_000, signal };
}

onLinux("a foreign listener is neither contacted nor stopped", async () => {
  let calls = 0;
  const foreign = Bun.serve({
    hostname: host, port: 0, fetch: () => { calls += 1; return Response.json({ status: "ok" }); },
  });
  const origin = originAt(foreign.port!);
  try {
    await expect(withOwnedNativeModel({
      ...launch(origin), work: async () => { throw new Error("Foreign listener reached scoring"); },
    })).rejects.toThrow("already has a listener");
    expect(calls).toBe(0);
    expect(await readNativeModel(origin, "/health", 1_000, signal)).not.toBeNull();
  } finally { await foreign.stop(true); }
});

onLinux("wrong loaded identity refuses scoring and reaps the process that reported it", async () => {
  const origin = await availableOrigin();
  await expect(withOwnedNativeModel({
    ...launch(origin, "foreign-model"), work: async () => { throw new Error("Wrong model reached scoring"); },
  })).rejects.toThrow("Native /props does not identify");
  expect(await readNativeModel(origin, "/health", 1_000, signal)).toBeNull();
});

onLinux("the owned native listener remains available through the closing scrape and is then reaped", async () => {
  const origin = await availableOrigin();
  expect(await withOwnedNativeModel({
    ...launch(origin), work: async model => {
      model.assertOwned();
      expect(await model.scrape()).toBe(counters);
      model.assertOwned();
      return 0;
    },
  })).toBe(0);
  expect(await readNativeModel(origin, "/health", 1_000, signal)).toBeNull();
});

onLinux("a forced native shutdown is recorded without losing completed work", async () => {
  const origin = await availableOrigin();
  const events: Array<{ event: string; code: string | undefined }> = [];
  expect(await withOwnedNativeModel({
    ...launch(origin, alias, "ignore"),
    shutdownMs: 20,
    forceMs: 1_000,
    observe: (event, code) => events.push({ event, code }),
    work: async () => 0,
  })).toBe(0);
  expect(events).toEqual([
    { event: "started", code: undefined },
    { event: "ready", code: undefined },
    { event: "stopped", code: "CLEANUP_FAILED" },
  ]);
  expect(await readNativeModel(origin, "/health", 1_000, signal)).toBeNull();
});

onLinux("a force-kill after a failed startup is still recorded", async () => {
  const origin = await availableOrigin();
  const events: Array<{ event: string; code: string | undefined }> = [];
  await expect(withOwnedNativeModel({
    ...launch(origin, "foreign-model", "ignore"),
    shutdownMs: 20,
    forceMs: 1_000,
    observe: (event, code) => events.push({ event, code }),
    work: async () => 0,
  })).rejects.toThrow("Native /props does not identify");
  expect(events).toEqual([
    { event: "started", code: undefined },
    { event: "failed", code: "STARTUP_FAILED" },
    { event: "failed", code: "CLEANUP_FAILED" },
  ]);
});

onLinux("cancellation and unexpected exit abort in-flight work without a success result", async () => {
  for (const mode of ["cancel", "exit"] as const) {
    const origin = await availableOrigin();
    const controller = new AbortController();
    await expect(withOwnedNativeModel({
      ...launch(origin), signal: controller.signal, work: async model => {
        const aborted = new Promise<never>((_, reject) =>
          model.signal.addEventListener("abort", () => reject(model.signal.reason), { once: true }));
        if (mode === "cancel") controller.abort(new Error("Council cancelled"));
        else void fetch(`${origin.url}/exit`, { redirect: "error" });
        return aborted;
      },
    })).rejects.toThrow(mode === "cancel" ? "Council cancelled" : "Owned native model exited");
    expect(await readNativeModel(origin, "/health", 1_000, signal)).toBeNull();
  }
});

onLinux("SIGKILL of the owner also stops the same-PID native child", async () => {
  const origin = await availableOrigin();
  const entry = import.meta.resolve("../src/own-native-model.ts");
  const owner = Bun.spawn([process.execPath, "-e", `
    import { withOwnedNativeModel } from ${JSON.stringify(entry)};
    await withOwnedNativeModel({
      ...${JSON.stringify(launch(origin))}, signal: new AbortController().signal,
      work: async () => { console.log("native-ready"); await Bun.sleep(10_000); return 0; },
    });
  `], { stdout: "pipe", stderr: "inherit" });
  const output = owner.stdout.getReader();
  try {
    const marker = await output.read();
    expect(new TextDecoder().decode(marker.value)).toContain("native-ready");
    expect(await readNativeModel(origin, "/health", 1_000, signal)).not.toBeNull();
    owner.kill("SIGKILL");
    await owner.exited;
    const deadline = performance.now() + 2_000;
    while ((await readNativeModel(origin, "/health", 100, signal)) !== null) {
      if (performance.now() >= deadline) throw new Error("Native child outlived the killed owner");
      await Bun.sleep(20);
    }
  } finally {
    output.releaseLock();
    if (owner.exitCode === null && owner.signalCode === null) owner.kill("SIGKILL");
    await owner.exited;
  }
});
