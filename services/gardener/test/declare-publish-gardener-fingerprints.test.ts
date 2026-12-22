/** Does the publish command refuse everything but its two attempts, and does a reply that breaks the delivery's proof rule fail the schema? */
import { describe, expect, test } from "bun:test";
import { GARDENER_LANDING_WORDS } from "../src/declare-gardener-landing";
import { GARDENER_SCHEMA_VERSION } from "../src/declare-gardener-protocol";
import { PublishGardenerFingerprintsRequestSchema, PublishGardenerFingerprintsResultSchema } from "../src/declare-publish-gardener-fingerprints";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "fedcba9876543210fedcba9876543210fedcba98";
const PATH = "state/raw/host-fingerprint/2026/11/30/01a29c96-d9ef-8bb7-b499-fd07a5576093.parquet";

describe("the publish command", () => {
  test.each([
    [{ plan_attempt: 1, history_attempt: 2 }],
    [{ plan_attempt: null, history_attempt: null }],
    [{ plan_attempt: 3, history_attempt: null }],
  ])("%o is a command", body => {
    expect(PublishGardenerFingerprintsRequestSchema.parse(body)).toEqual(body);
  });

  test.each([
    ["no keys", {}],
    ["a runner left out", { plan_attempt: 1 }],
    ["the other runner left out", { history_attempt: 1 }],
    ["attempt 0", { plan_attempt: 0, history_attempt: null }],
    ["a negative attempt", { plan_attempt: null, history_attempt: -1 }],
    ["a fraction", { plan_attempt: 1.5, history_attempt: null }],
    ["an attempt that is text", { plan_attempt: "1", history_attempt: null }],
    ["a path", { plan_attempt: "../state", history_attempt: null }],
    ["a key it does not declare", { plan_attempt: 1, history_attempt: null, run_id: "2026-11-30-17" }],
    ["a folder", { plan_attempt: 1, history_attempt: null, incoming: "/etc" }],
  ])("%s is not a command", (_name, body) => {
    expect(PublishGardenerFingerprintsRequestSchema.safeParse(body).success).toBe(false);
  });
});

const reply = (changes: Record<string, unknown> = {}) => ({
  version: GARDENER_SCHEMA_VERSION, status: "published", landing: "landed", candidate: COMMIT, base: OTHER, observed_tip: COMMIT,
  push_count: 1, refusal_paths: [], evidence_files: [PATH], ...changes,
});

describe("the publish reply", () => {
  test("is the delivery's proof in the delivery's own words, whatever word it ended in", () => {
    const proofs = {
      landed: {}, "already-on-main": { candidate: null, base: null, push_count: 0 }, "no-changes": { candidate: null, base: null, observed_tip: null, push_count: 0 },
      stale: { refusal_paths: [PATH] }, lost: {}, "integrity-refused": { candidate: null, base: null, push_count: 0, refusal_paths: [PATH] },
      refused: {}, "preparation-failure": { candidate: null, base: null, observed_tip: null, push_count: 0 },
    } as const satisfies Record<(typeof GARDENER_LANDING_WORDS)[number], Record<string, unknown>>;

    for (const word of GARDENER_LANDING_WORDS) {
      expect(PublishGardenerFingerprintsResultSchema.safeParse(reply({ landing: word, ...proofs[word] })).success).toBe(true);
    }
  });

  test.each([
    ["a word that is not one of the eight", { landing: "published" }],
    ["a candidate with no parent", { base: null }],
    ["a parent with no candidate", { candidate: null }],
    ["a candidate that was never pushed", { push_count: 0 }],
    ["a push with no candidate", { candidate: null, base: null }],
    ["a landing that names no tip that holds it", { observed_tip: null }],
    ["a status that is not published", { status: "landed" }],
    ["a path that is not a plain relative one", { refusal_paths: ["/etc/passwd"] }],
    ["a file that is not a plain relative one", { evidence_files: ["state/raw/../x"] }],
    ["more files than the runners can have made", { evidence_files: Array.from({ length: 8 }, (_, index) => `${PATH}.${index}`) }],
    ["a key it does not declare", { detail: "pushed" }],
    ["free text where a commit belongs", { candidate: "the candidate" }],
  ])("is refused for %s", (_name, changes) => {
    expect(PublishGardenerFingerprintsResultSchema.safeParse(reply(changes)).success).toBe(false);
  });
});
