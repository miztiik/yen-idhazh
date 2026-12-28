/** Exercise Council's real leased HTTP draw and the lifetime of its native children. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cp, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createConnection, type Socket } from "node:net";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { reserveLoopbackPorts } from "../../../tools/council-caller/test/reserve-loopback-ports";
import { ClusterDrawRequest, ClusterHealth, DRAW_PATH, HEALTH_PATH, LEASE_HEADER } from "../src/declare-cluster-draw";
import { loadClusterEncoderTask } from "../src/load-cluster-encoder-task";
import { openClusterDraw } from "../src/open-cluster-draw";
import { ownClusterDrawProcess } from "../src/own-cluster-draw-process";
import { readClusterDrawPlan } from "../src/read-cluster-draw-plan";

const checkout = resolve(import.meta.dir, "../../..");
const request = {
  date: "2026-12-06", run_id: "2026-12-08-1000", attempt: 1, cutoff: "2026-12-06T23:59:59Z",
  articles: [], lower_threshold: 0.7, gaps: [],
};
async function isolatedRoot() {
  const variable = join(checkout, "backend", "var");
  await mkdir(variable, { recursive: true });
  const root = await mkdtemp(join(variable, "draw-http-test-"));
  try {
    const plan = await readClusterDrawPlan(checkout);
    for (const file of ["config/hono-server.json", "config/text-encoder/settings.json",
      "config/cluster-stories/settings.json", plan.recipeFile, plan.presetFile]) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await cp(join(checkout, file), join(root, file));
    }
    const reserved = await reserveLoopbackPorts(2);
    await reserved.release();
    const [encoderPort, clusterPort] = reserved.ports;
    const hono = await Bun.file(join(root, "config", "hono-server.json")).json();
    hono.listeners["text-encoder"].port = encoderPort;
    await writeFile(join(root, "config", "hono-server.json"), JSON.stringify(hono));
    const settings = await Bun.file(join(root, "config", "cluster-stories", "settings.json")).json();
    settings.host.listener.port = clusterPort;
    await writeFile(join(root, "config", "cluster-stories", "settings.json"), JSON.stringify(settings));
    await symlink(join(checkout, "services"), join(root, "services"), process.platform === "win32" ? "junction" : "dir");
    const raw = await readFile(join(root, plan.presetFile));
    const preset = z.object({ assets: z.array(z.object({ path: z.string() })) }).parse(JSON.parse(raw.toString("utf8")));
    const stamp = createHash("sha256").update(raw).digest("hex");
    for (const { path } of preset.assets) {
      const relative = join("backend", "var", "text-encoder", stamp, path);
      await mkdir(dirname(join(root, relative)), { recursive: true });
      await link(join(checkout, relative), join(root, relative));
    }
    return { root, plan: await readClusterDrawPlan(root) };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

test("the native HTTP draw retains its recipe across dates, refuses invalid input and closes its listener", async () => {
  const { root, plan } = await isolatedRoot();
  const owner = openClusterDraw(root, plan, new AbortController().signal);
  try {
    const cluster = await owner.connection();
    const first = await cluster.draw(request, new AbortController().signal);
    expect(first.recipe).toEqual(cluster.recipe.recipe);
    expect(first.histogram.stamp).toBe(cluster.recipe.recipe.score_sha256);
    expect(first.pairs).toEqual([]);
    const invalid = { ...request, extra: true };
    await expect(cluster.draw(invalid, new AbortController().signal)).rejects.toThrow();
    const cancelled = AbortSignal.abort(new Error("cancelled draw"));
    await expect(cluster.draw(request, cancelled)).rejects.toThrow("cancelled draw");
    const next = { ...request, date: "2026-12-07", cutoff: "2026-12-07T23:59:59Z" };
    const second = await cluster.draw(next, new AbortController().signal);
    expect(second.recipe).toEqual(first.recipe);
    expect(second.sampling.date).toBe(next.date);
    const story = (ordinal: number, title: string, summary: string) => ({ day: next.date, article: {
      item_id: `world-0${ordinal}`, vertical: "world", source_url: `https://wire.test/${ordinal}`,
      source_id: `wire-${ordinal}`, source_name: `Wire ${ordinal}`, title, summary,
      published_at: `${next.date}T12:00:00Z`, time_source: "feed", band: "high", rank_score: 1, introduced_by_run: 1,
    } });
    const paired = await cluster.draw(ClusterDrawRequest.parse({ ...next, articles: [
      story(1, "Harbor berth reopens", "Passengers boarded the ferry after repairs."),
      story(2, "Harbor berth reopens", "The ferry berth reopened once repairs ended."),
      story(3, "Storm warning issued", "Forecasters expect heavy rain along the coast."),
    ] }), new AbortController().signal);
    expect(paired.pairs.filter(pair => pair.headline).map(pair => pair.rescaled_score)).toEqual([1]);
    // Three addresses are too few for the hubness adjustment, so publishing's score is the plain one.
    expect(paired.pairs.map(pair => pair.rescaled_score)).toEqual(paired.pairs.map(pair => pair.score));
    expect((await fetch(new URL(HEALTH_PATH, plan.origin))).status).toBe(403);
  } finally {
    try { await owner.close(); }
    finally { await rm(root, { recursive: true, force: true }); }
  }
  await expect(fetch(new URL(HEALTH_PATH, plan.origin))).rejects.toThrow();
});

test("a foreign lease is never adopted and the cluster is reaped before its encoder", async () => {
  const { root, plan } = await isolatedRoot();
  let clusterPid: number | undefined;
  try {
    const runTextEncoderTask = await loadClusterEncoderTask(root);
    const code = await runTextEncoderTask({ root, preset: plan.presetFile, command: [] }, async (binding, directory, signal) => {
      const child = ownClusterDrawProcess(root, plan, binding, directory);
      try {
        await child.ready(signal);
        const health = ClusterHealth.parse(await (await fetch(new URL(HEALTH_PATH, plan.origin), {
          headers: child.headers,
        })).json());
        clusterPid = health.pid;
        const foreign = ownClusterDrawProcess(root, plan, binding, directory);
        try { await expect(foreign.ready(signal)).rejects.toThrow(); }
        finally { await foreign.close(); }
        const invalid = await fetch(new URL(DRAW_PATH, plan.origin), {
          method: "POST", headers: { ...child.headers, "content-type": "application/json" },
          body: JSON.stringify({ ...request, model: "foreign" }),
        });
        expect(invalid.status).toBe(422);
        expect(await invalid.json()).toMatchObject({ status: "refused", code: "INVALID_REQUEST" });
        const healthy = await fetch(new URL(HEALTH_PATH, plan.origin), { headers: child.headers });
        expect(healthy.status).toBe(200);
      } finally { await child.close(); }
      expect(() => process.kill(clusterPid!, 0)).toThrow();
      {
        const stalled = ownClusterDrawProcess(root, { ...plan, clusterShutdownMs: 1 }, binding, directory);
        let upload: Socket | undefined;
        try {
          await stalled.ready(signal);
          const health = ClusterHealth.parse(await (await fetch(new URL(HEALTH_PATH, plan.origin), {
            headers: stalled.headers,
          })).json());
          const address = new URL(plan.origin);
          upload = createConnection({ host: address.hostname, port: Number(address.port) });
          const connection = upload;
          await new Promise<void>((resolve, reject) => {
            connection.once("connect", resolve);
            connection.on("error", reject);
          });
          connection.write(`POST ${DRAW_PATH} HTTP/1.1\r\nHost: ${address.host}\r\n`
            + `${LEASE_HEADER}: ${stalled.headers[LEASE_HEADER]}\r\nContent-Type: application/json\r\n`
            + "Transfer-Encoding: chunked\r\n\r\n1\r\n{\r\n");
          const deadline = AbortSignal.timeout(1_000);
          for (;;) {
            const busy = await fetch(new URL(DRAW_PATH, plan.origin), {
              method: "POST", headers: { ...stalled.headers, "content-type": "application/json" },
              body: "{}", signal: deadline,
            });
            const reply = await busy.json();
            if (busy.status === 503) {
              expect(reply).toMatchObject({ status: "refused", code: "BUSY" });
              break;
            }
            expect(busy.status).toBe(422);
            await Bun.sleep(10);
          }
          await expect(stalled.close()).rejects.toThrow("shutdown exceeded");
          expect(() => process.kill(health.pid, 0)).toThrow();
        } finally {
          upload?.destroy();
          await Promise.allSettled([stalled.close()]);
        }
      }
      {
        const path = join(root, "config", "cluster-stories", "settings.json");
        const settings = await Bun.file(path).json();
        await writeFile(path, JSON.stringify({ ...settings, request_timeout_ms: 1 }));
        const limited = ownClusterDrawProcess(root, await readClusterDrawPlan(root), binding, directory);
        try {
          await limited.ready(signal);
          const reply = await fetch(new URL(DRAW_PATH, plan.origin), {
            method: "POST", headers: { ...limited.headers, "content-type": "application/json" },
            body: JSON.stringify({ ...request, articles: [{ day: request.date, article: {
              item_id: "world-01", vertical: "world", source_url: "https://wire.test/one",
              source_id: "wire", source_name: "Wire", title: "Harbor berth reopens",
              summary: "Passengers boarded the ferry after repairs.",
              published_at: "2026-12-06T12:00:00Z", time_source: "feed",
              band: "high", truncated: false, rank_score: 1, introduced_by_run: 1,
            } }] }),
          });
          expect(reply.status).toBe(503);
          expect(await reply.json()).toMatchObject({ status: "refused", code: "ENCODER_FAILED" });
          const health = await fetch(new URL(HEALTH_PATH, plan.origin), { headers: limited.headers });
          expect(ClusterHealth.parse(await health.json()).status).toBe("failed");
        } finally { await limited.close(); }
      }
      expect((await fetch(new URL("/api/2026-12-08/get-text-encoder-health", binding.origin), {
        headers: { "x-text-encoder-lease": binding.lease },
      })).status).toBe(200);
      return 0;
    });
    expect(code).toBe(0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("parent cancellation closes the owned cluster instead of leaving a reusable draw", async () => {
  const { root, plan } = await isolatedRoot();
  const cancellation = new AbortController();
  const owner = openClusterDraw(root, plan, cancellation.signal);
  try {
    const cluster = await owner.connection();
    cancellation.abort(new Error("cancel Council preparation"));
    await expect(owner.close()).rejects.toThrow();
    await expect(cluster.draw(request, new AbortController().signal)).rejects.toThrow();
    await expect(fetch(new URL(HEALTH_PATH, plan.origin))).rejects.toThrow();
  } finally {
    await Promise.allSettled([owner.close()]);
    await rm(root, { recursive: true, force: true });
  }
});

test("a recipe changed after admission remains fatal even when startup cleanup succeeds", async () => {
  const { root, plan } = await isolatedRoot();
  const recipe = join(root, plan.recipeFile);
  await writeFile(recipe, `${await readFile(recipe, "utf8")}\n`);
  const owner = openClusterDraw(root, plan, new AbortController().signal);
  try {
    await expect(owner.connection()).rejects.toThrow("ENCODER_TASK_FAILED");
    await expect(owner.close()).rejects.toThrow("ENCODER_TASK_FAILED");
    await expect(fetch(new URL(HEALTH_PATH, plan.origin))).rejects.toThrow();
  } finally {
    await Promise.allSettled([owner.close()]);
    await rm(root, { recursive: true, force: true });
  }
});
