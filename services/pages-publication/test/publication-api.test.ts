/** Does the publication API decide from recorded GitHub replies, refuse safely and report events? */
import { expect, test } from "bun:test";
import { readTraceContext, writeTraceContext, createRootContext } from "@idhazh/common-contracts";
import { createPagesApp } from "../src/create-pages-app";
import type { GhRun } from "../src/create-gh-evidence-source";
import type { PagesDiagnosticEvent } from "../src/create-pages-event";
import { DECIDE_PUBLICATION_PATH, GET_PAGES_HEALTH_PATH, GET_PAGES_SCHEMA_PATH } from "../src/declare-api-paths";
import { DecidePublicationResultSchema, PAGES_CONTRACT_VERSION } from "../src/declare-publication-contracts";
import { loadPagesConfig } from "../src/load-pages-config";

const config = await loadPagesConfig(new URL("../../../config/pages-publication.json", import.meta.url));
const ORIGIN = "http://127.0.0.1:8802";
const TIP = "a".repeat(40);
const BASE = "repos/example/site";

/** Replies recorded from `gh api --jq`, keyed by endpoint and, for CI runs, the trigger. */
function recordedGh(replies: Readonly<Record<string, unknown>>, calls: string[] = []): GhRun {
  return async args => {
    const endpoint = args[1]!;
    const event = args.find(value => value.startsWith("event="));
    const key = event === undefined ? endpoint : `${endpoint}?${event}`;
    calls.push(key);
    if (!(key in replies)) return { code: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)", timedOut: false };
    return { code: 0, stdout: JSON.stringify(replies[key]), stderr: "", timedOut: false };
  };
}

function api(gh: GhRun) {
  const events: PagesDiagnosticEvent[] = [];
  const app = createPagesApp({
    config, gh, git: async () => { throw new Error("This case needs no Git comparison"); },
    record: { root: ".", stateRoot: "state", deliver: false }, writeEvent: event => events.push(event),
  });
  const decide = (body: unknown, headers: Record<string, string> = {}) => app.fetch(new Request(
    `${ORIGIN}${DECIDE_PUBLICATION_PATH}`,
    { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) },
  ));
  return { app, events, decide };
}

const request = {
  version: PAGES_CONTRACT_VERSION, event_name: "schedule", tip: TIP,
  dispatched_ref: "main", default_branch: "main", repository: "example/site",
};

test("an automatic decision reads bounded CI and deployment evidence and reports one event", async () => {
  const calls: string[] = [];
  const { decide, events } = api(recordedGh({
    [`${BASE}/actions/workflows/ci.yml/runs?event=push`]: [
      { id: 9, run_number: 9, head_sha: TIP, status: "completed", conclusion: "success", event: "push" },
      { id: 8, run_number: 8, head_sha: "8".repeat(40), status: "completed", conclusion: "success", event: "push" },
    ],
    [`${BASE}/actions/workflows/ci.yml/runs?event=workflow_dispatch`]: [],
    [`${BASE}/actions/runs/9/jobs`]: [{ name: "gates", conclusion: "success" }],
    [`${BASE}/deployments`]: [{ id: 3, sha: TIP, ref: "other" }, { id: 2, sha: TIP, ref: "main" }],
    [`${BASE}/deployments/2/statuses`]: [{ state: "in_progress" }],
  }, calls));
  const parent = createRootContext();
  const response = await decide(request, writeTraceContext(parent));
  expect(response.status).toBe(200);
  const result = DecidePublicationResultSchema.parse(await response.json());
  expect(result).toMatchObject({
    publish: true, reason_code: "ci_verified_data_only",
    evidence: { conclusion: "success", checked: TIP, deployed: null },
  });
  expect(calls).not.toContain(`${BASE}/actions/runs/8/jobs`);
  expect(events.map(event => event.type)).toEqual(["pages_publication_decided"]);
  expect(readTraceContext({ traceparent: events[0]!.traceparent })!.traceId).toBe(parent.traceId);
});

test("an unreachable GitHub refuses with its status and publishes nothing", async () => {
  const { decide, events } = api(recordedGh({}));
  const response = await decide(request);
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ version: PAGES_CONTRACT_VERSION, status: "refused", code: "PAGES_GITHUB_UNAVAILABLE" });
  expect(events[0]).toMatchObject({ type: "pages_publication_failed", data: { http_status: 404 } });
});

test("an invalid request is refused, and health and schema answer without GitHub", async () => {
  const { app, decide, events } = api(recordedGh({}));
  const refused = await decide({ ...request, dispatched_ref: "main\nmalicious=true" });
  expect(refused.status).toBe(400);
  expect((await refused.json() as { code: string }).code).toBe("PAGES_INVALID_REQUEST");
  expect(events.map(event => event.type)).toEqual(["pages_publication_failed"]);
  expect((await app.fetch(new Request(`${ORIGIN}${GET_PAGES_HEALTH_PATH}`))).status).toBe(200);
  const schema = await (await app.fetch(new Request(`${ORIGIN}${GET_PAGES_SCHEMA_PATH}`))).json() as {
    decide: { request: { properties: object } };
  };
  expect(Object.keys(schema.decide.request.properties)).toContain("repository");
});
