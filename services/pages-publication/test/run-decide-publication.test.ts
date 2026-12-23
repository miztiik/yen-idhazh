/** Does the workflow entry start a real listener, obtain a decision and write step outputs? */
import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HonoServerConfigSchema, HONO_SETTINGS_VERSION, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { formatStepOutputs, runDecidePublication } from "../src/run-decide-publication";

async function isolatedRoot() {
  const root = await mkdtemp(join(tmpdir(), "pages-api-task-"));
  await mkdir(join(root, "config"), { recursive: true });
  for (const name of ["hono-server.json", "pages-publication.json"]) {
    await copyFile(new URL(`../../../config/${name}`, import.meta.url), join(root, "config", name));
  }
  const { hostname } = await loadHonoSettings(root, "pages-publication");
  const reservation = Bun.serve({ hostname, port: 0, fetch: () => new Response() });
  const port = reservation.port!;
  await reservation.stop(true);
  const path = join(root, "config", "hono-server.json");
  const map = HonoServerConfigSchema.parse(await Bun.file(path).json());
  if (map.version !== HONO_SETTINGS_VERSION) throw new Error("Expected the current listener map");
  map.listeners["pages-publication"].port = port;
  await Bun.write(path, JSON.stringify(map));
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test("a supervised publication API answers one manual dispatch with step outputs", async () => {
  const fixture = await isolatedRoot();
  try {
    const tip = "c".repeat(40);
    const result = await runDecidePublication(fixture.root, {
      EVENT_NAME: "workflow_dispatch", TIP: tip, DISPATCHED_REF: "main", DEFAULT_BRANCH: "main",
      GITHUB_REPOSITORY: "example/site", GITHUB_RUN_ID: "42", GITHUB_RUN_ATTEMPT: "1",
    });
    expect(formatStepOutputs(result)).toBe(
      `ref=${tip}\npublish=true\nreason=a person asked for a publish\nreason_code=manual_dispatch\n`,
    );
  } finally {
    await fixture.cleanup();
  }
}, 60_000);
