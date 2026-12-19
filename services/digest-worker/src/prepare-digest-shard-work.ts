/** Prepare and save one shard's labelled articles and source-analysis evidence. */
import { readDigestSelection } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import {
  analyzeDigestArticle,
  readDigestTextAnalysisSettings,
} from "./analyze-digest-article";
import type { DigestTextAnalysisResult, DigestTextAnalysisTransport } from "./analyze-digest-article";
import { labelDigestArticles } from "./classify-digest-labels";
import { prepareDigestShardArticles } from "./prepare-digest-shard-articles";
import { writeDigestPreparedArticle } from "./write-digest-item-members";
import { measureDigestOperations } from "./measure-digest-operations";
import { observeDigestTextAnalysis } from "./observe-digest-text-analysis";
import { createDigestTrace } from "./record-digest-trace";
import type { createDigestWorkEvents } from "./record-digest-work-events";

type Selection = ReturnType<typeof readDigestSelection>;

export type PreparedDigestWork = {
  selected: Selection["articles"][number];
  article: Article;
  sourceText: string;
  analysis: DigestTextAnalysisResult;
  startedAt: string;
  started: number;
  ready: number;
  index: number;
};

function utcNow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/u, "Z");
}

export async function prepareDigestShardWork(input: {
  root: string;
  selection: Selection;
  shard: number;
  dispatchCount: number;
  truncationCapTokens: number;
  minimumSourceWords: number;
  itemsDirectory: string;
  signal: AbortSignal;
  textAnalysisTransport?: DigestTextAnalysisTransport;
  searchBinding?: string | null;
  sealedItemIds?: ReadonlySet<string>;
  onReady?: () => Promise<void>;
  onItemStarted?: (article: Article, startedAt: string) => void;
  events?: ReturnType<typeof createDigestWorkEvents>;
  operation?: OperationMetadata;
  observations?: ReturnType<typeof measureDigestOperations>;
  trace?: ReturnType<typeof createDigestTrace>;
}): Promise<PreparedDigestWork[]> {
  const prepared = prepareDigestShardArticles(input)
    .map((item, index) => ({ ...item, index }))
    .filter(item => !input.sealedItemIds?.has(item.selected.item_id));
  if (prepared.length === 0) return [];
  const { decisions } = await labelDigestArticles({
    root: input.root,
    articles: prepared.map(({ selected, fields }) => {
      if (typeof fields.text !== "string" || !fields.text) {
        throw new Error("Prepared digest article is missing its source text");
      }
      return { item_id: selected.item_id, title: selected.title, text: fields.text };
    }),
    signal: input.signal,
    bindingValue: input.searchBinding,
    operation: input.operation,
    observations: input.observations,
    trace: input.trace,
  });
  const settings = await readDigestTextAnalysisSettings(input.root);
  await input.onReady?.();
  const work: PreparedDigestWork[] = [];
  for (const [decisionIndex, item] of prepared.entries()) {
    input.signal.throwIfAborted();
    const decision = decisions[decisionIndex];
    if (decision === undefined || decision.item_id !== item.selected.item_id) {
      throw new Error("Digest label decision differs from the selected article");
    }
    const article = ArticleSchema.parse({
      ...item.fields,
      section_id: decision.section_id,
      tags: decision.tags,
    });
    if (article.text === null) throw new Error("Prepared digest article is missing its source text");
    const started = performance.now();
    const startedAt = utcNow();
    input.onItemStarted?.(article, startedAt);
    const request = {
      settings,
      text: article.text,
      signal: input.signal,
      transport: input.textAnalysisTransport,
      operation: input.operation,
    };
    const analyze = (operation: OperationMetadata | undefined) =>
      input.observations === undefined || operation === undefined
        ? analyzeDigestArticle({ ...request, operation })
        : observeDigestTextAnalysis({
          ...request, operation, observations: input.observations,
          ...(input.trace === undefined ? {} : { measurementOperation: operation }),
        });
    const analysis = input.trace === undefined
      ? await analyze(input.operation)
      : await input.trace.run(operation => analyze(operation), input.signal, "analyze", article.item_id);
    input.events?.stageDone({ item_id: article.item_id, item_index: item.index }, "analyze", analysis.elapsed_ms);
    if (analysis.outcome !== "ok") {
      console.error(JSON.stringify({
        event: "digest_text_analysis_degraded",
        item_id: article.item_id,
        outcome: analysis.outcome,
      }));
    }
    await writeDigestPreparedArticle(input.itemsDirectory, article);
    work.push({
      selected: item.selected,
      article,
      sourceText: item.sourceText,
      analysis,
      startedAt,
      started,
      ready: performance.now(),
      index: item.index,
    });
  }
  return work;
}
