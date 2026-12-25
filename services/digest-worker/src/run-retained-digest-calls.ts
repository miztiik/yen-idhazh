/** Run fresh native Work on already validated Articles, in the operator's selected order. */
import { mkdir } from "node:fs/promises";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { VisualDataSchema } from "@idhazh/common-contracts/schemas/visual-data";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { analyzeDigestArticle, readDigestTextAnalysisSettings } from "./analyze-digest-article";
import type { DigestTextAnalysisTransport } from "./analyze-digest-article";
import { buildDigestPipelineInputs } from "./build-digest-pipeline-inputs";
import { digestVisualAssetPath } from "./build-digest-visual-decision";
import { createDigestModelExchange } from "./digest-model-exchange";
import { HEALTH_MEMBER_SUFFIX, SUMMARY_MEMBER_SUFFIX, VISUAL_MEMBER_SUFFIX } from "./digest-item-members";
import { processDigestShardWork } from "./process-digest-shard-work";
import type { DigestServing } from "./read-digest-serving-model";
import type { readReplayArticles, readReplaySelection } from "./read-retained-digest-inputs";
import { readDigestWorkSettings } from "./run-digest-shard";
import { serializeDigestWorkerJson } from "./serialize-digest-worker-json";
import { createDigestCaptureWriter } from "./write-digest-private-capture";
import { writeDigestPipelineInputs } from "./write-digest-item-members";

type Sealed = Parameters<NonNullable<Parameters<typeof processDigestShardWork>[0]["retainCompletedItem"]>>[0];
const encode = (text: string) => new TextEncoder().encode(text);

async function writeReplayItem(itemRoot: string, item: Sealed) {
  const { article, summary, itemsDirectory } = item;
  let { visual, health } = item;
  const prefix = join(itemsDirectory, article.item_id);
  if (summary !== undefined) {
    await writeAtomically(`${prefix}${SUMMARY_MEMBER_SUFFIX}`, encode(serializeDigestWorkerJson(summary)));
  }
  if (visual?.data_path != null) {
    const expected = digestVisualAssetPath(health.date, article.item_id);
    if (visual.data_path !== expected || visual.spec === null
      || VisualDataSchema.parse(JSON.parse(visual.spec)).item_id !== article.item_id) {
      throw new Error("Retained Digest chart does not match its article and date");
    }
    try {
      const path = join(itemRoot, "assets", ...expected.split("/"));
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeAtomically(path, encode(visual.spec));
    } catch {
      visual = VisualDecisionSchema.parse({
        ...visual, visual_state: "render_failed", data_path: null, rendered_type: null, marks: null,
        failure_detail: "The compiled chart asset could not be saved.",
      });
      health = ItemHealthRowSchema.parse({ ...health, rendered_type: null, marks: null });
    }
  }
  if (visual !== undefined) {
    await writeAtomically(`${prefix}${VISUAL_MEMBER_SUFFIX}`, encode(serializeDigestWorkerJson(visual)));
  }
  await writeAtomically(`${prefix}${HEALTH_MEMBER_SUFFIX}`, encode(serializeDigestWorkerJson(health)));
  return summary?.status === "ok" && visual !== undefined && visual.visual_state !== "render_failed";
}

export async function runRetainedDigestCalls(input: {
  root: string;
  outputs: string;
  selection: ReturnType<typeof readReplaySelection>;
  admitted: ReturnType<typeof readReplayArticles>;
  writer: WriterIdentity;
  serving: DigestServing;
  deadline: number;
  signal: AbortSignal;
  textAnalysisTransport?: DigestTextAnalysisTransport;
}) {
  const { root, outputs, admitted, signal, serving } = input;
  const writer = WriterIdentitySchema.parse(input.writer);
  if (admitted.length === 0 || writer.run_id === input.selection.run_id || writer.shard !== 0
    || !writer.run_id.startsWith(`${input.selection.date}-`)) {
    throw new Error("Retained Digest requires fresh Work on the source UTC date");
  }
  const configRoot = join(root, "config");
  const { logging } = await readDigestWorkSettings(configRoot);
  if (!logging.capture_prompts || !logging.capture_replies) throw new Error("Retained Digest requires prompt and reply capture");
  const textSettings = await readDigestTextAnalysisSettings(root);
  const exchange = await createDigestModelExchange(root, serving, configRoot);
  const selection = {
    ...input.selection, run_id: writer.run_id, attempt: writer.attempt, producer_sha: writer.git_sha,
    articles: admitted.map(({ selected }) => ({ ...selected, worker_assignment: 0 })),
  };
  const failures: string[] = [];
  const cpuModel = cpus()[0]?.model;
  for (const [index, { selected, article }] of admitted.entries()) {
    signal.throwIfAborted();
    const itemRoot = join(outputs, article.item_id);
    const itemsDirectory = join(itemRoot, "items");
    const captures = join(itemRoot, "captures");
    await mkdir(itemRoot, { mode: 0o700 });
    await mkdir(captures, { mode: 0o700 });
    let runtimeFacts: Parameters<typeof processDigestShardWork>[0]["runtimeFacts"];
    const localExchange = { ...exchange };
    const inputs = await buildDigestPipelineInputs({
      root, exchange: localExchange, articles: [article], signal,
      onTurnMarkers: markers => {
        localExchange.onModelCall = createDigestCaptureWriter({
          directory: captures, markers, keepPrompt: true, keepReply: true,
        });
      },
      onRuntimeFacts: facts => { runtimeFacts = facts; },
    });
    await writeDigestPipelineInputs(itemsDirectory, inputs);
    const started = performance.now();
    const startedAt = new Date().toISOString().replace(/\.\d{3}Z$/u, "Z");
    const sourceText = article.text!;
    const analysis = await analyzeDigestArticle({
      settings: textSettings, text: sourceText, signal, transport: input.textAnalysisTransport,
    });
    const diagnostic = {
      event: "digest_retained_text_analysis", item_id: article.item_id,
      outcome: analysis.outcome, elapsed_ms: analysis.elapsed_ms, http_status: analysis.http_status,
      mentions: analysis.mentions.length, sentences: analysis.sentences.length,
      dropped_mentions: analysis.dropped_mentions, dropped_sentences: analysis.dropped_sentences,
    };
    writeEventLine(diagnostic);
    await writeAtomically(join(captures, `${article.item_id}.text-analysis.log`), encode(`${JSON.stringify(diagnostic)}\n`));
    await processDigestShardWork({
      selection, writer, itemsDirectory, exchange: localExchange, deadline: input.deadline, signal,
      contextTokens: localExchange.contextWindowTokens!, cpuModel, runtimeFacts,
      work: [{ selected, article, sourceText, analysis, startedAt, started, ready: performance.now(), index }],
      retainCompletedItem: async item => {
        try {
          if (!await writeReplayItem(itemRoot, item)) failures.push(article.item_id);
        } catch { failures.push(article.item_id); }
      },
    });
  }
  if (failures.length > 0) throw new Error(`Retained Digest failed for selected items: ${failures.join(", ")}`);
}
