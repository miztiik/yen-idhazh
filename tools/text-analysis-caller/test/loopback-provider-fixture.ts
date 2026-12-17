/** Lightweight loopback HTTP child server for testing process supervision and CloudEvents. */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const kind = process.argv[2];
const root = process.argv[3];
const behavior = process.argv[4] ?? "ready";

if (kind === undefined || root === undefined) {
  process.exit(2);
}

const TRACEPARENT = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00";

function emitEvent(source: string, type: string, data: Record<string, unknown>): void {
  const line = JSON.stringify({
    specversion: "1.0",
    id: randomUUID(),
    source,
    type,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    traceparent: TRACEPARENT,
    data,
  });
  process.stderr.write(`${line}\n`);
}

if (kind === "spacy") {
  const settings = JSON.parse(
    readFileSync(join(root, "config/text-analysis/settings.json"), "utf8"),
  ) as { listener: { host: string; port: number } };
  const source = "/services/text-analysis";
  emitEvent(source, "text-analysis.service.started", {
    level: "INFO",
    enabled: true,
    status: "starting",
    active_requests: 0,
    max_concurrent_requests: 2,
    pool_ready: false,
  });
  let readyEmitted = false;
  const server = Bun.serve({
    hostname: settings.listener.host,
    port: settings.listener.port,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/api/2026-11-08/get-spacy-health") {
        if (!readyEmitted) {
          readyEmitted = true;
          emitEvent(source, "text-analysis.service.ready", {
            level: "INFO",
            enabled: true,
            status: "ready",
            active_requests: 0,
            max_concurrent_requests: 2,
            pool_ready: true,
          });
        }
        return Response.json({
          enabled: true,
          status: "ready",
          active_requests: 0,
          max_concurrent_requests: 2,
          pool_ready: true,
          spacy_version: "3.8.18",
          default_features: ["sentences"],
          allowed_features: ["sentences", "named_entities", "important_terms"],
          languages: [
            {
              language: "en",
              enabled: true,
              default_profile: "lg",
              supported_features: ["sentences", "named_entities", "important_terms"],
              default_features: ["named_entities", "important_terms"],
              important_terms_limit: 25,
              profiles: [
                { profile: "sm", package: "en_core_web_sm", model_version: "3.8.0" },
                { profile: "md", package: "en_core_web_md", model_version: "3.8.0" },
                { profile: "lg", package: "en_core_web_lg", model_version: "3.8.0" },
              ],
            },
          ],
        });
      }
      if (url.pathname === "/api/2026-11-08/run-ner-spacy" && request.method === "POST") {
        const body = (await request.json()) as {
          text: string;
          model_profile?: string;
          features?: string[];
        };
        const selected = body.features ?? ["named_entities", "important_terms"];
        const codepoints = Array.from(body.text);
        const firstWord = body.text.trim().split(/\s+/)[0] ?? "OpenAI";
        const start = codepoints.findIndex((_, idx) =>
          codepoints.slice(idx, idx + Array.from(firstWord).length).join("") === firstWord,
        );
        const span = {
          text: firstWord,
          start_char: start,
          end_char: start + Array.from(firstWord).length,
          sentence_index: 0,
        };
        const features = selected.map(name => {
          if (name === "named_entities") {
            return {
              feature: "named_entities",
              status: "complete",
              data: {
                entities: [{ text: firstWord, type: "organization", occurrences: [span] }],
              },
              error: null,
            };
          }
          if (name === "important_terms") {
            return {
              feature: "important_terms",
              status: "complete",
              data: { terms: [{ text: firstWord, score: 0.12, occurrences: [span] }] },
              error: null,
            };
          }
          return {
            feature: name,
            status: "complete",
            data: { sentences: [span] },
            error: null,
          };
        });
        emitEvent(source, "text-analysis.request.completed", {
          level: "INFO",
          language: "en",
          model_profile: body.model_profile ?? "lg",
          package: `en_core_web_${body.model_profile ?? "lg"}`,
          model_version: "3.8.0",
          spacy_version: "3.8.18",
          requested_features: selected,
          feature_statuses: selected.map(name => ({
            feature: name,
            status: "complete",
            error_code: null,
          })),
          active_requests: 0,
          max_concurrent_requests: 2,
          model_load_ms: 1,
          analysis_ms: 2,
          total_ms: 3,
          result_status: "complete",
        });
        return Response.json({
          status: "complete",
          language: "en",
          model: {
            profile: body.model_profile ?? "lg",
            package: `en_core_web_${body.model_profile ?? "lg"}`,
            model_version: "3.8.0",
            spacy_version: "3.8.18",
          },
          features,
        });
      }
      return new Response("{}", { status: 404 });
    },
  });
  process.on("SIGTERM", () => {
    void server.stop(true).finally(() => {
      emitEvent(source, "text-analysis.service.stopped", {
        level: "INFO",
        enabled: true,
        status: "stopped",
        active_requests: 0,
        max_concurrent_requests: 2,
        pool_ready: true,
      });
      process.exit(0);
    });
  });
} else if (kind === "gliner") {
  const settings = JSON.parse(
    readFileSync(join(root, "config/text-analysis/gliner/settings.json"), "utf8"),
  ) as { listener: { host: string; port: number } };
  const source = "/services/text-analysis/gliner";
  emitEvent(source, "gliner.service.started", { status: "starting", enabled: true });
  if (behavior === "exit-early") {
    emitEvent(source, "gliner.service.failed", {
      status: "failed",
      enabled: true,
      error_code: "MODEL_UNAVAILABLE",
    });
    process.exit(1);
  }
  let readyEmitted = false;
  const server = Bun.serve({
    hostname: settings.listener.host,
    port: settings.listener.port,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/api/2026-11-08/get-gliner-health") {
        if (!readyEmitted) {
          readyEmitted = true;
          emitEvent(source, "gliner.service.ready", { status: "ready", enabled: true });
        }
        return Response.json({ enabled: true, status: "ready", error: null });
      }
      if (url.pathname === "/api/2026-11-08/analyze-text-gliner" && request.method === "POST") {
        const body = (await request.json()) as {
          text: string;
          include_confidence?: boolean;
          include_spans?: boolean;
          schema: {
            entities?: Record<string, unknown>;
            structures?: Record<string, unknown>;
            classifications?: { task: string; labels: Record<string, string>; multi_label?: boolean }[];
          };
        };
        const result: Record<string, unknown> = {};
        if (body.schema.entities !== undefined) {
          const firstWord = body.text.trim().split(/\s+/)[0] ?? "OpenAI";
          const start = Array.from(body.text).findIndex((_, idx, arr) =>
            arr.slice(idx, idx + Array.from(firstWord).length).join("") === firstWord,
          );
          const mention = {
            text: firstWord,
            start,
            end: start + Array.from(firstWord).length,
            confidence: 0.91,
          };
          const entityLabels = Object.keys(body.schema.entities);
          result.entities = Object.fromEntries(
            entityLabels.map((label, idx) => [label, idx === 0 ? [mention] : []]),
          );
          if (body.schema.structures !== undefined) {
            result.events = [];
          }
        }
        for (const cls of body.schema.classifications ?? []) {
          const firstLabel = Object.keys(cls.labels)[0]!;
          const selection = { label: firstLabel, confidence: 0.84 };
          result[cls.task] = cls.multi_label ? [selection] : selection;
        }
        emitEvent(source, "gliner.request.completed", {
          operation: "analyze-text-gliner",
          status: "complete",
        });
        return Response.json({ result });
      }
      return new Response("{}", { status: 404 });
    },
  });
  process.on("SIGTERM", () => {
    void server.stop(true).finally(() => {
      emitEvent(source, "gliner.service.stopped", { status: "stopped", enabled: true });
      process.exit(0);
    });
  });
}
