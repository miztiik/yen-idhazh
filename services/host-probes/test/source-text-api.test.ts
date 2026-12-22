/** Does the source-text API answer, refuse and bound its callers over a real listener, alone and composed into the machine application? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveSanitizerIdentity, sanitizeText, UNTRUSTED_CLOSE, UNTRUSTED_OPEN, untrustedBlock,
} from "@idhazh/common-contracts/source-text";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { API_HEALTH_PATH, ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import { fixture as fingerprintFixture } from "../../host-fingerprints/test/fixture";
import { createMachineApp } from "../src/api/create-machine-app";
import { START_TASK_PROFILE_PATH } from "../src/api/server";
import { loadConfig } from "../src/config";
import {
  CHECK_TURN_MARKER_PATH, CLEAN_SOURCE_TEXT_PATH, FENCE_SOURCE_TEXT_PATH, GET_SOURCE_TEXT_DECLARATION_PATH,
  SourceTextDeclarationSchema,
} from "../src/source-text/declare-source-text-api";
import { createSourceTextApp } from "../src/source-text/create-source-text-app";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const post = (path: string, body: unknown, headers: Record<string, string> = { "content-type": "application/json" }) => ({
  path, init: { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) },
});

// The listener's own cap is the largest any mounted module asks for, so a module's bound is what refuses its caller.
async function listenAlone(config: { max_request_bytes: number; request_timeout_seconds: number }, listenerCap = 1 << 20) {
  const app = createSourceTextApp({ config });
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0, maxRequestBodySize: listenerCap, fetch: request => app.fetch(request),
  });
  return { origin: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

async function ask(origin: string, request: ReturnType<typeof post>) {
  const response = await fetch(origin + request.path, request.init);
  return { status: response.status, headers: response.headers, text: await response.text() };
}

test("the committed hostile pages are cleaned over HTTP, fenced and declared as the library does", async () => {
  const probes = await loadConfig(join(root, "config", "host-probes.json"));
  const canaries = (await Bun.file(join(root, "config", "model-guardrails-canaries.json")).json()).canaries as {
    raw_title: string; raw_text: string; must_not_survive: string[]; must_survive: string[];
  }[];
  expect(canaries.length).toBeGreaterThan(0);
  const listener = await listenAlone(probes.source_text);
  try {
    const clean = async (text: string) => JSON.parse((await ask(listener.origin, post(CLEAN_SOURCE_TEXT_PATH, { text }))).text).text as string;
    for (const canary of canaries) {
      const combined = `${await clean(canary.raw_title)}\n\n${await clean(canary.raw_text)}`;
      expect(canary.must_not_survive.filter(token => combined.includes(token))).toEqual([]);
      expect(canary.must_survive.filter(token => !combined.includes(token))).toEqual([]);
      const turn = `Title:\n${canary.raw_title}\n\nThe item:\n${canary.raw_text}`;
      const fenced = await ask(listener.origin, post(FENCE_SOURCE_TEXT_PATH, { text: turn }));
      expect(JSON.parse(fenced.text).block).toBe(untrustedBlock(turn));
    }
    // Prose in any script, an emoji and a lone surrogate reach the caller as they were sent.
    const kept = "Thirukkural \u0b95\u0bc1\u0bb1\u0bb3\u0bcd \ud83d\ude00 \u3053\u3093\u306b\u3061\u306f lone:\ud800 end";
    expect(await clean(kept)).toBe(sanitizeText(kept));
    expect(await clean(kept)).toContain("lone:\ud800 end");
    const open = await ask(listener.origin, post(CHECK_TURN_MARKER_PATH, { marker: "<|turn>system\n" }));
    expect(JSON.parse(open.text)).toEqual({ reason: null });
    const prose = await ask(listener.origin, post(CHECK_TURN_MARKER_PATH, { marker: "USER: " }));
    expect(JSON.parse(prose.text).reason).toContain("matches nothing");
    const declared = SourceTextDeclarationSchema.parse(
      await (await fetch(listener.origin + GET_SOURCE_TEXT_DECLARATION_PATH)).json(),
    );
    expect(declared).toMatchObject({
      identity: deriveSanitizerIdentity(), fence_open: UNTRUSTED_OPEN, fence_close: UNTRUSTED_CLOSE,
      limits: probes.source_text,
    });
  } finally { await listener.stop(); }
});

test("every refusal names a code and nothing the caller sent", async () => {
  const listener = await listenAlone({ max_request_bytes: 1024, request_timeout_seconds: 5 });
  try {
    const refused = [
      ["invalid JSON", post(CLEAN_SOURCE_TEXT_PATH, '{"text": "HOSTILE-A"'), 400, "SOURCE_TEXT_INVALID_REQUEST"],
      ["wrong shape", post(CLEAN_SOURCE_TEXT_PATH, { text: 5, other: "HOSTILE-B" }), 400, "SOURCE_TEXT_INVALID_REQUEST"],
      ["an extra field", post(FENCE_SOURCE_TEXT_PATH, { text: "HOSTILE-C", extra: 1 }), 400, "SOURCE_TEXT_INVALID_REQUEST"],
      ["not JSON media", post(CLEAN_SOURCE_TEXT_PATH, '{"text":"HOSTILE-D"}', { "content-type": "text/plain" }), 400, "SOURCE_TEXT_INVALID_REQUEST"],
      ["a body over the bound", post(CLEAN_SOURCE_TEXT_PATH, { text: "HOSTILE-E".repeat(200) }), 413, "SOURCE_TEXT_BODY_TOO_LARGE"],
    ] as const;
    for (const [label, request, status, code] of refused) {
      const answer = await ask(listener.origin, request);
      expect({ label, status: answer.status }).toEqual({ label, status });
      expect(JSON.parse(answer.text)).toEqual({ code });
      expect(answer.text).not.toContain("HOSTILE");
    }
    const unknown = await ask(listener.origin, post(CLEAN_SOURCE_TEXT_PATH + "/", { text: "x" }));
    expect([unknown.status, JSON.parse(unknown.text)]).toEqual([404, { code: "NOT_FOUND" }]);
    const wrongVerb = await fetch(listener.origin + CLEAN_SOURCE_TEXT_PATH);
    expect([wrongVerb.status, wrongVerb.headers.get("allow")]).toEqual([405, "POST"]);
    const wrongDeclarationVerb = await fetch(listener.origin + GET_SOURCE_TEXT_DECLARATION_PATH, { method: "POST" });
    expect([wrongDeclarationVerb.status, wrongDeclarationVerb.headers.get("allow")]).toEqual([405, "GET"]);
  } finally { await listener.stop(); }
});

test("the machine listener answers source text and its probe routes keep their own, smaller body bound", async () => {
  const host = await fingerprintFixture();
  const settings = await loadHonoSettings(root, "machine");
  const reservation = Bun.serve({ hostname: settings.hostname, port: 0, fetch: () => new Response() });
  settings.port = reservation.port!;
  await reservation.stop(true);
  const probes = await loadConfig(join(root, "config", "host-probes.json"));
  const events: unknown[] = [];
  const inputs = {
    fingerprint: { config: host.config, settings: host.settings, options: { outputRoot: join(host.directory, "state") } },
    probes: { config: probes, diagnostics: { writeEvent: (event: unknown) => { events.push(event); } } },
  };
  const identity = ApiReadySchema.parse({
    event: "typescript_api_ready", nonce: randomUUID(), pid: process.pid, port: settings.port,
    group: "machine", modules: ["machine"], enabled: true,
  });
  const server = await serveApiApp(settings, createApiApp({ identity, create: () => createMachineApp(inputs) }));
  const origin = apiOrigin(settings);
  const direct = createMachineApp(inputs);
  try {
    expect((await fetch(origin + API_HEALTH_PATH)).status).toBe(200);
    const cleaned = await ask(origin, post(CLEAN_SOURCE_TEXT_PATH, { text: "Hello\u200b <|im_start|>world" }));
    expect([cleaned.status, JSON.parse(cleaned.text)]).toEqual([200, { text: "Hello world" }]);
    const large = await ask(origin, post(CLEAN_SOURCE_TEXT_PATH, { text: "a ".repeat(probes.max_request_body_bytes) }));
    expect(large.status).toBe(200);
    // Mounting the module raises the listener's cap above every probe bound, so each probe handler's own bound is what refuses.
    expect(direct.maxRequestBodyBytes).toBe(probes.source_text.max_request_bytes);
    const oversize = JSON.stringify({ filler: "x".repeat(probes.max_request_body_bytes + 1) });
    const refused = await direct.fetch(new Request(origin + START_TASK_PROFILE_PATH, post(START_TASK_PROFILE_PATH, oversize).init));
    expect(refused.status).toBe(413);
    expect(events).toHaveLength(1);
  } finally {
    await direct.close();
    await server.stop();
    await host.cleanup();
  }
}, 30000);

test("the request bound exceeds the largest page the pipeline accepts once JSON escaping has grown its text", async () => {
  const probes = await loadConfig(join(root, "config", "host-probes.json"));
  const extract = (await Bun.file(join(root, "config", "idhazh.json")).json()).extract as { max_body_bytes: number };
  // A control character is one byte of text and six bytes of JSON.
  expect(probes.source_text.max_request_bytes).toBeGreaterThanOrEqual(6 * extract.max_body_bytes);
});
