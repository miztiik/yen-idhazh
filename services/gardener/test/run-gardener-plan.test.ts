/** Does the owner CLI print the planner's four step outputs through a real child, and refuse with one code, the file and rule of a refused config, and an exit status? */
import { afterAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServerEvidenceSchema, serverEvidenceFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { formatGardenerPlanOutputs } from "../src/format-gardener-plan-outputs";
import { planGardenerShards } from "../src/plan-gardener-shards";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { buildDeclaration, writeCommittedFile, writeGarden } from "./build-gardener-config";
import {
  COMMITTED_CONFIG, copyCommittedGarden, makeCheckoutRoot, removeCheckoutRoots, REVISION, writeServiceConfig,
} from "./build-gardener-service";

afterAll(removeCheckoutRoots);

const CLI = fileURLToPath(new URL("../src/run-gardener-plan.ts", import.meta.url));
const EVIDENCE = "backend/var/gardener/plan";
const SCHEDULED = { event: "schedule", telemetry_proof: false, force: false };
const PROOF = { event: "workflow_dispatch", telemetry_proof: true, force: false };
// Text no line the owner prints may repeat: what a committed file said is never part of a refusal.
const MARKER = "marker-text-from-the-file";
// Nothing the runner set for this test run may steer the owner, so only what a case names is in its environment.
const inheritedEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GITHUB_")));

async function runOwner(root: string, env: Record<string, string>) {
  const child = Bun.spawn([process.execPath, CLI], {
    cwd: root, stdout: "pipe", stderr: "pipe",
    env: { ...inheritedEnv, GITHUB_SHA: REVISION, GITHUB_RUN_ID: "17", GITHUB_RUN_ATTEMPT: "1", ...env },
  });
  try {
    const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, stderr, exitCode, lines: stderr.split("\n") };
  } finally {
    child.kill();
  }
}

async function buildCommittedRoot(): Promise<string> {
  const root = await makeCheckoutRoot();
  await writeServiceConfig(root);
  await copyCommittedGarden(root);
  return root;
}

async function expectedOutputs(dispatch: typeof SCHEDULED): Promise<string> {
  const { plan, history_allowed } = planGardenerShards(await readGardenerDeclarations(COMMITTED_CONFIG), dispatch);
  return `${formatGardenerPlanOutputs(plan, history_allowed).join("\n")}\n`;
}

describe("the owner over the committed declarations", () => {
  test("prints exactly the four lines the pure planner prints, leaves its evidence, and exits 0", async () => {
    const root = await buildCommittedRoot();

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "schedule" });

    expect(owner.stdout).toBe(await expectedOutputs(SCHEDULED));
    expect(owner.stdout.split("\n")).toHaveLength(5);
    expect(owner.exitCode).toBe(0);
    const evidence = createServerEvidenceSchema(z.never()).parse(JSON.parse(await readFile(join(root, EVIDENCE, serverEvidenceFilename("gardener")), "utf8")));
    expect(evidence).toMatchObject({ group: "gardener", run_id: "17", startup: "ready", shutdown: "stopped", exit_code: 0, error_code: null });
  }, 180_000);

  test("reads a manual dispatch's event file once and prints the narrowed plan, with history not allowed", async () => {
    const root = await buildCommittedRoot();
    await writeCommittedFile(root, "event.json", JSON.stringify({ inputs: { telemetry_proof: "true", force: "false" } }));

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: join(root, "event.json") });

    expect(owner.stdout).toBe(await expectedOutputs(PROOF));
    expect(owner.stdout).toContain("history_allowed=false\n");
    expect(owner.exitCode).toBe(0);
  }, 180_000);
});

describe("a refused run", () => {
  test("a dispatch that forces a telemetry proof prints no step output, ends with the code INPUT and exits 2", async () => {
    const root = await buildCommittedRoot();
    await writeCommittedFile(root, "event.json", JSON.stringify({ inputs: { telemetry_proof: "true", force: "true" } }));

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: join(root, "event.json") });

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("INPUT");
    expect(owner.exitCode).toBe(2);
  }, 180_000);

  test("a declaration that breaks its contract prints no step output, ends with CONFIG_REFUSED, its file and the rule, and exits 2", async () => {
    const root = await makeCheckoutRoot();
    await writeServiceConfig(root);
    await writeGarden(join(root, "config"), 2, { traces: buildDeclaration("retention"), seen: buildDeclaration("retention") });
    await writeCommittedFile(join(root, "config"), "gardener/seen.json", JSON.stringify({ ...buildDeclaration("retention"), kind: MARKER }));

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "schedule" });

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("CONFIG_REFUSED config/gardener/seen.json invalid_union@kind");
    expect(owner.stderr).not.toContain(MARKER);
    expect(owner.exitCode).toBe(2);
  }, 180_000);

  test("a run with no revision is refused as INPUT before any child is started", async () => {
    const root = await buildCommittedRoot();

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "schedule", GITHUB_SHA: "" });

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("INPUT");
    expect(owner.exitCode).toBe(2);
    expect(await Bun.file(join(root, EVIDENCE, serverEvidenceFilename("gardener"))).exists()).toBe(false);
  }, 180_000);
});
