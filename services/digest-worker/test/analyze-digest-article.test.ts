import { expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  analyzeDigestArticle,
  createDigestTextAnalysisRequest,
  readDigestTextAnalysisResponse,
  readDigestTextAnalysisSettings,
} from "../src/analyze-digest-article";

const settings = {
  base_url: "http://127.0.0.1:3020",
  language: "en" as const,
  request_timeout_seconds: 1,
  max_response_bytes: 4096,
};

async function writeSettings(root: string, baseUrl = "http://127.0.0.1:3020", maxResponseBytes = 4096): Promise<void> {
  await mkdir(join(root, "config"), { recursive: true });
  await writeFile(
    join(root, "config", "idhazh.json"),
    JSON.stringify({
      text_analysis: {
        base_url: baseUrl,
        language: "en",
        request_timeout_seconds: 15,
        max_response_bytes: maxResponseBytes,
      },
    }),
  );
}

function analysisResult(mentions: unknown[], sentences: unknown[]) {
  return {
    status: "complete",
    language: "en",
    model: {
      profile: "lg",
      package: "en_core_web_lg",
      model_version: "3.8.0",
      spacy_version: "3.8.18",
    },
    features: [
      {
        feature: "entities",
        status: "complete",
        data: { mentions },
        error: null,
      },
      {
        feature: "sentences",
        status: "complete",
        data: { sentences },
        error: null,
      },
    ],
  };
}

test("text-analysis request uses the committed loopback destination and requested features", async () => {
  const root = join(tmpdir(), `digest-worker-text-analysis-${crypto.randomUUID()}`);
  try {
    await writeSettings(root);
    const settings = await readDigestTextAnalysisSettings(root);
    const request = createDigestTextAnalysisRequest(
      settings,
      "A sanitized article.",
      new AbortController().signal,
    );
    expect(request.url.hostname).toBe("127.0.0.1");
    expect(request.url.pathname).toBe("/api/2026-11-08/run-ner-spacy");
    expect(request.init.method).toBe("POST");
    expect(request.init.redirect).toBe("error");
    expect(request.init.proxy).toBe("");
    expect(JSON.parse(request.init.body)).toEqual({
      text: "A sanitized article.",
      language: "en",
      features: ["entities", "sentences"],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("worker's copied route and feature list remain aligned with the spaCy wire contract", async () => {
  const source = await readFile(
    new URL("../../../tools/text-analysis-caller/src/contracts/spacy-wire.schema.ts", import.meta.url),
    "utf8",
  );
  expect(source).toContain(
    'export const SPACY_ANALYZE_PATH = "/api/2026-11-08/run-ner-spacy" as const;',
  );
  expect(source).toContain('if (item.feature === "entities")');
  expect(source).toContain('if (item.feature === "sentences")');
});

test("text-analysis destination rejects a non-loopback committed URL", async () => {
  const root = join(tmpdir(), `digest-worker-text-analysis-${crypto.randomUUID()}`);
  try {
    await writeSettings(root, "http://analysis.example.test");
    await expect(readDigestTextAnalysisSettings(root)).rejects.toThrow(
      "Digest text-analysis destination must be a committed loopback address",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("text-analysis rejects an invalid response byte limit", async () => {
  const root = join(tmpdir(), `digest-worker-text-analysis-${crypto.randomUUID()}`);
  try {
    await writeSettings(root, "http://127.0.0.1:3020", 0);
    await expect(readDigestTextAnalysisSettings(root)).rejects.toThrow("settings are invalid");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a refused loopback connection degrades text analysis", async () => {
  const socket = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const base_url = `http://127.0.0.1:${socket.port}`;
  socket.stop(true);

  expect(await analyzeDigestArticle({
    settings: { ...settings, base_url },
    text: "A sanitized article.",
    signal: new AbortController().signal,
  })).toMatchObject({ outcome: "unreachable", mentions: [], sentences: [], http_status: null });
});

test("text analysis preserves unexpected errors and caller cancellation", async () => {
  const unexpected = Object.assign(new Error("Unexpected transport failure"), { code: "EACCES" });
  const controller = new AbortController();
  const input = { settings, text: "A sanitized article.", signal: controller.signal };
  await expect(analyzeDigestArticle({
    ...input, transport: async () => { throw unexpected; },
  })).rejects.toBe(unexpected);

  const observerError = new TypeError("Response observer failed");
  await expect(analyzeDigestArticle({
    ...input, transport: async () => new Response(null),
    onResponse: () => { throw observerError; },
  })).rejects.toBe(observerError);

  const cancelled = new Error("Cancelled by caller");
  await expect(analyzeDigestArticle({
    ...input,
    transport: async () => {
      controller.abort(cancelled);
      throw Object.assign(new Error("Recorded refusal"), { code: "ConnectionRefused" });
    },
  })).rejects.toBe(cancelled);
});

test("response spans bind to source code points and malformed siblings do not erase valid mentions", () => {
  const text = "😀 Ada met Acme.";
  const recorded = analysisResult(
    [
      { text: "Ada", start_char: 2, end_char: 5, sentence_index: 0, label: "PERSON" },
      { text: "not met", start_char: 6, end_char: 9, sentence_index: 0, label: "ORG" },
    ],
    [{ text, start_char: 0, end_char: 15, sentence_index: 0 }],
  );
  const result = readDigestTextAnalysisResponse(text, recorded, 7, 200);
  expect(result.mentions).toEqual([{ label: "PERSON", start_char: 2, end_char: 5 }]);
  expect(result.sentences).toEqual([{ text, start_char: 0, end_char: 15 }]);
  expect(result.dropped_mentions).toBe(1);
  expect(result.outcome).toBe("ok");

  const malformedSibling = {
    features: [
      recorded.features[0],
      {
        feature: "sentences",
        status: "complete",
        data: { sentences: [{ text, start_char: "0", end_char: 15 }] },
      },
    ],
  };
  const partial = readDigestTextAnalysisResponse(text, malformedSibling, 8, 200);
  expect(partial.mentions).toEqual([{ label: "PERSON", start_char: 2, end_char: 5 }]);
  expect(partial.sentences).toEqual([]);
  expect(partial.dropped_sentences).toBe(1);
  expect(partial.outcome).toBe("malformed");
});
