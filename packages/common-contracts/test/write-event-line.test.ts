/** Does each event reach the run log whole, and does the console shorten it only then? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RUN_LOG_SETTINGS_VERSION, RunLogSettingsSchema } from "../src/load-run-log-settings";
import { recordEventLine, RUN_LOG_ENV } from "../src/write-event-line";

test("a run log that cannot be written leaves the whole line on the console", () => {
  process.env[RUN_LOG_ENV] = tmpdir();
  try {
    expect(recordEventLine({ type: "fixture" })).toBe('{"type":"fixture"}');
  } finally { delete process.env[RUN_LOG_ENV]; }
});

test("a broken settings file leaves the line whole instead of stopping the process", async () => {
  const root = await mkdtemp(join(tmpdir(), "run-log-"));
  try {
    await mkdir(join(root, "config"));
    await writeFile(join(root, "config", "run-log.json"), "{");
    process.env[RUN_LOG_ENV] = join(root, "events.log");
    expect(recordEventLine({ type: "fixture" }, undefined, root)).toBe('{"type":"fixture"}');
  } finally {
    delete process.env[RUN_LOG_ENV];
    await rm(root, { recursive: true, force: true });
  }
});

test("the console shows a short line only once the run log holds the event whole", async () => {
  const root = await mkdtemp(join(tmpdir(), "run-log-"));
  const event = {
    specversion: "1.0", id: "e-1", source: "/services/fixture", type: "hono.server", time: "2026-12-25T00:00:00Z",
    data: { server_name: "hono-server", group: "gardener", phase: "ready", code: null },
  };
  try {
    await mkdir(join(root, "config"));
    await writeFile(join(root, "config", "run-log.json"), JSON.stringify({
      version: RUN_LOG_SETTINGS_VERSION, console: "short", short_omits: ["specversion", "id", "source", "data.server_name"],
    }));
    expect(recordEventLine(event, undefined, root)).toBe(JSON.stringify(event));
    process.env[RUN_LOG_ENV] = join(root, "events.log");
    expect(recordEventLine(event, undefined, root))
      .toBe('{"time":"2026-12-25T00:00:00Z","type":"hono.server","group":"gardener","phase":"ready"}');
    expect(await readFile(join(root, "events.log"), "utf8")).toBe(`${JSON.stringify(event)}\n`);
    expect(RunLogSettingsSchema.safeParse(
      await Bun.file(new URL("../../../config/run-log.json", import.meta.url)).json(),
    ).success).toBe(true);
  } finally {
    delete process.env[RUN_LOG_ENV];
    await rm(root, { recursive: true, force: true });
  }
});
