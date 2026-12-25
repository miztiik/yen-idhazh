/** Emit the existing body-free Work events from actual request lifetimes and sealed rows. */
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { DigestCaptureFacts, DigestModelCall, DigestModelCallObservation } from "./measure-digest-model-calls";
import { digestCallTiming } from "./record-digest-item-timing";

type Address = Pick<ItemHealthRow, "item_id" | "item_index">;
type Stage = "analyze" | "summarize" | "publish";
type EventName = "item.start" | "stage.done" | "model.waiting" | "item.done" | "item.abandoned" | "shard.done";
type Slowest = Pick<ItemHealthRow, "item_id" | "source_id" | "item_total_ms">;
type Cells = Partial<Omit<ItemHealthRow, "stage"> & DigestCaptureFacts> & {
  stage?: Stage | ItemHealthRow["stage"];
  call?: DigestModelCall;
  waited_s?: number;
  reply_chars?: number | null;
  items?: number;
  failures?: Record<string, number>;
  slowest?: Slowest | null;
  visual_outcomes?: {
    requested_types: Record<string, number>;
    measured_requests: number;
    wasted_decode_rate: number | null;
  };
};

function publicItemCells({
  canonical_url: _url, detail: _detail, failed_field: _field, failed_rule: _rule, ...cells
}: Partial<ItemHealthRow>) {
  return cells;
}

export function createDigestWorkEvents(input: {
  runId: string;
  shard: number;
  item_lines: boolean;
  stage_lines: boolean;
  waiting_heartbeat_seconds: number;
  write?: (line: string) => void;
}) {
  const write = input.write ?? ((line: string) => writeEventLine(JSON.parse(line), line));
  const failures = new Map<string, number>();
  const requestedTypes = new Map<string, number>();
  let items = 0;
  let visualRequests = 0;
  let wasted = 0;
  let slowest: Slowest | null = null;
  function emit(src: "summarize" | "publish", name: EventName, cells: Cells) {
    write(JSON.stringify({
      ts: new Date().toISOString(), src, v: "1", run: input.runId, name,
      machine_shard: input.shard, ...cells,
    }));
  }
  function count(row: ItemHealthRow) {
    items += 1;
    const abandoned = row.code === "shard_out_of_time";
    if (abandoned || row.outcome === "failed") {
      const code = abandoned ? "abandoned" : row.code ?? "unknown";
      failures.set(code, (failures.get(code) ?? 0) + 1);
    }
    if (!abandoned && row.item_total_ms !== null && row.item_total_ms > (slowest?.item_total_ms ?? -1)) {
      slowest = { item_id: row.item_id, source_id: row.source_id, item_total_ms: row.item_total_ms };
    }
    if (row.planned_type !== null && row.downgrade_depth !== null) {
      requestedTypes.set(row.planned_type, (requestedTypes.get(row.planned_type) ?? 0) + 1);
      visualRequests += 1;
      if (row.planned_type !== row.rendered_type) wasted += 1;
    }
  }
  return {
    itemStarted(cells: Partial<ItemHealthRow> & Address) {
      if (input.item_lines) emit("summarize", "item.start", publicItemCells(cells));
    },
    stageDone(address: Address, stage: Stage, ms: number) {
      if (input.stage_lines) emit(stage === "publish" ? stage : "summarize", "stage.done",
        { ...address, stage, waited_s: ms / 1000 });
    },
    startCall(address: Address, call: DigestModelCall, signal: AbortSignal) {
      if (input.waiting_heartbeat_seconds === 0 || signal.aborted) return undefined;
      const started = performance.now();
      const timer = setInterval(() => {
        emit("summarize", "model.waiting", {
          ...address, call, waited_s: Math.trunc(performance.now() - started) / 1000,
        });
      }, input.waiting_heartbeat_seconds * 1000);
      timer.unref();
      function stop() {
        clearInterval(timer);
        signal.removeEventListener("abort", stop);
      }
      signal.addEventListener("abort", stop, { once: true });
      return stop;
    },
    callDone(address: Address, observation: DigestModelCallObservation, capture: DigestCaptureFacts | undefined) {
      if (!input.stage_lines) return;
      const { call, readings } = observation;
      const { wallMs, finishReason, cachePct, prefillRate, decodeRate } = digestCallTiming(observation);
      emit("summarize", "stage.done", {
        ...address, ...capture, stage: "summarize", call, reply_chars: readings?.replyChars ?? null,
        [`${call}_kind`]: readings === null ? null : call === "summary" ? "summarize" : "visual_plan",
        [`${call}_ms`]: wallMs, [`${call}_finish_reason`]: finishReason,
        [`${call}_input_tokens`]: readings?.inputTokens ?? null, [`${call}_output_tokens`]: readings?.outputTokens ?? null,
        [`${call}_cached_tokens`]: readings?.cachedTokens ?? null, [`${call}_cache_pct`]: cachePct,
        [`${call}_prefill_ms`]: readings?.prefillMs ?? null, [`${call}_decode_ms`]: readings?.decodeMs ?? null,
        [`${call}_prefill_tokens_per_s`]: prefillRate, [`${call}_decode_tokens_per_s`]: decodeRate,
      });
    },
    countRetained(row: ItemHealthRow) {
      if (input.item_lines) count(row);
    },
    itemSealed(row: ItemHealthRow) {
      if (!input.item_lines) return;
      count(row);
      emit("publish", row.code === "shard_out_of_time" ? "item.abandoned" : "item.done", publicItemCells(row));
    },
    shardDone() {
      if (!input.item_lines) return;
      emit("publish", "shard.done", {
        items, failures: Object.fromEntries(failures), slowest,
        visual_outcomes: {
          requested_types: Object.fromEntries(requestedTypes), measured_requests: visualRequests,
          wasted_decode_rate: visualRequests === 0 ? null : wasted / visualRequests,
        },
      });
    },
  };
}
