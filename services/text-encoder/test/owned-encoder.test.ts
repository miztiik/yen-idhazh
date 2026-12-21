import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RecordTaskPerformanceResponseSchema } from "@idhazh/task-performance/api";
import { ENCODE_PATH, EncodeTextsResultSchema, EncoderRefusalSchema, HEALTH_PATH, LEASE_HEADER } from "../src/declare-encoder-contracts";
import { VERIFY_STORY_PAIRS_PATH, VerifyStoryPairsResultSchema } from "../src/declare-verifier-contracts";
import { EncoderEventSchema } from "../src/create-encoder-event";
import { checkoutPath, loadEncoderConfig } from "../src/load-encoder-config";
import { ENCODER_RECEIPT } from "../src/record-encoder-task";
import { runTextEncoderTask } from "../src/run-text-encoder-task";

test("owned FP32 model reconciles ordered vectors, admitted work and its terminal receipt", async () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const config = await loadEncoderConfig({ root, requireVerifier: true });
  expect(config.verifier).toBeNull();
  const variable = join(root, "backend", "var");
  await mkdir(variable, { recursive: true });
  const scratch = await mkdtemp(join(variable, "encoder-test-"));
  let ownedDirectory: string | undefined;
  let origin: string | undefined;
  const day = new Date().toISOString().slice(0, 10);
  const runId = `${day}-1`;
  const recording = join(scratch, "launch.json");
  try {
    await writeFile(recording, JSON.stringify({
      execution: { run_id: runId, attempt: 1, pipeline_name: "text-encoder-ci",
        shard: 0, git_sha: "a".repeat(40), accounting_days: [day] },
      state_root: checkoutPath(root, join(scratch, "state")),
    }));
    const exit = await runTextEncoderTask({ root, command: [], "recording-context": recording },
      async (binding, directory) => {
        ownedDirectory = directory;
        origin = binding.origin;
        const noLease = await fetch(`${origin}${HEALTH_PATH}`);
        expect(noLease.status).toBe(403);
        expect(EncoderRefusalSchema.parse(await noLease.json()).code).toBe("LEASE_FORBIDDEN");
        const headers = { [LEASE_HEADER]: binding.lease, "Content-Type": "application/json" };
        const foreign = await fetch(`${origin}${HEALTH_PATH}`, { headers: { ...headers, Origin: "https://example.invalid" } });
        expect(EncoderRefusalSchema.parse(await foreign.json()).code).toBe("ORIGIN_FORBIDDEN");
        const retired = await fetch(`${origin}/api/2026-12-06/get-text-encoder-health`, { headers });
        expect(retired.status).toBe(404);
        const response = await fetch(`${origin}${ENCODE_PATH}`, {
          method: "POST", headers, signal: AbortSignal.timeout(binding.request_timeout_ms),
          body: JSON.stringify({ texts: [
            "Keep <|image|> as literal text \u{1f30d}.", "\u0085",
            " the".repeat(binding.encoder.max_tokens - 32),
            " the".repeat(binding.encoder.max_tokens + 1),
          ] }),
        });
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        const result = EncodeTextsResultSchema.parse(await response.json());
        expect(result.encoder).toEqual(binding.encoder);
        expect(result.results.map(value => value.status)).toEqual(["encoded", "skipped", "encoded", "skipped"]);
        const first = result.results[0];
        const complete = result.results[2];
        if (first?.status !== "encoded") throw new Error("Real encoder did not return a vector");
        if (complete?.status !== "encoded") throw new Error("Real encoder did not accept the whole long input");
        expect(first.vector).toHaveLength(binding.encoder.dimensions);
        expect(Math.hypot(...first.vector)).toBeCloseTo(1, 6);
        // The former 2,048-token limit would refuse this text before a forward.
        expect(complete.tokens_in).toBeGreaterThan(2048);
        expect(complete.tokens_in).toBeLessThanOrEqual(binding.encoder.max_tokens);
        expect(result.work).toMatchObject({ tokens_in: first.tokens_in + complete.tokens_in,
          successful_texts: 2, forwards: 2, skips: 2 });
        expect(result.results[1]).toEqual({ status: "skipped", code: "EMPTY_TEXT", tokens_in: 0 });
        expect(result.results[3]).toMatchObject({ status: "skipped", code: "TOKEN_LIMIT" });
        expect(result.results[3]!.tokens_in).toBeGreaterThan(binding.encoder.max_tokens);

        const verifyResp = await fetch(`${origin}${VERIFY_STORY_PAIRS_PATH}`, {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(binding.request_timeout_ms),
          body: JSON.stringify({
            pairs: [
              {
                left_title: "Serbia mourns as deadly blast at explosives factory kills at least 13",
                left_summary: "An explosion ripped through the Prva Iskra munitions plant near Belgrade on Saturday.",
                right_title: "Serbian munitions factory blast kills 11, injures over 1,700",
                right_summary: "Emergency crews searched the Prva Iskra explosives plant near Belgrade after Saturday's blast.",
              },
              {
                left_title: "Trump gutting DOJ antitrust as CIA shares China AI secrets",
                left_summary: "Officials briefed US model labs on foreign intelligence while antitrust leadership changed.",
                right_title: "Nvidia halts China shipments of four AI chips",
                right_summary: "Nvidia paused shipments of its L20 and RTX Pro chips to Chinese distributors.",
              },
            ],
          }),
        });
        expect(verifyResp.status).toBe(200);
        const verifyOut = VerifyStoryPairsResultSchema.parse(await verifyResp.json());
        expect(verifyOut.status).toBe("unavailable");
        expect(verifyOut.verifier).toBeNull();
        expect(verifyOut.results.map(value => value.status)).toEqual(["unavailable", "unavailable"]);
        expect(verifyOut.work).toMatchObject({
          tokens_in: 0, successful_texts: 0, forwards: 0, skips: 2,
        });
        return 0;
      });
    expect(exit).toBe(0);
    if (ownedDirectory === undefined || origin === undefined) throw new Error("Encoder never advertised readiness");
    const receipt = RecordTaskPerformanceResponseSchema.parse(await Bun.file(join(ownedDirectory, ENCODER_RECEIPT)).json());
    expect(receipt.status).toBe("written");
    const log = await readFile(join(ownedDirectory,
      `hono-server_text-encoder_${day.replaceAll("-", "_")}_${runId}_1.log`), "utf8");
    const events = log.trim().split("\n").flatMap(line => {
      const parsed = EncoderEventSchema.safeParse(JSON.parse(line));
      return parsed.success ? [parsed.data] : [];
    });
    const completed = events.find(event => event.data.phase === "completed");
    if (completed === undefined || !("work" in completed.data) || receipt.status !== "written") {
      throw new Error("Encoder work has no verified terminal receipt");
    }
    expect(receipt.row).toMatchObject({ task_name: "encode-texts", outcome: "success",
      tokens_in: completed.data.work.tokens_in, model_calls: 2, model_seconds: completed.data.work.model_seconds });
    expect(events.some(event => event.data.phase === "stopped")).toBe(true);
    expect(await Bun.file(join(ownedDirectory, "encoder-binding.json")).exists()).toBe(false);
    expect(log).not.toContain("Keep <|image|>");
    await expect(fetch(`${origin}${HEALTH_PATH}`, { signal: AbortSignal.timeout(1000) })).rejects.toThrow();
  } finally {
    if (ownedDirectory !== undefined) await rm(ownedDirectory, { recursive: true });
    await rm(scratch, { recursive: true });
  }
});
