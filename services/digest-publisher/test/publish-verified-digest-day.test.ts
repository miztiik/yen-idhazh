/** Are candidate bases verified before the no-story paths are selected? */
import { expect, test } from "bun:test";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { RunRecordSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import {
  AT, DATE, selectedArticle, selection, shard, workerPayloads,
} from "../../../backend/digest-publication/test/read-worker-fixtures";
import { inspectVerifiedDigestCandidate } from "../src/publish-verified-digest-day";

function candidateInput() {
  const article = selectedArticle(1);
  const admission = admitDigestInput({
    source: { runId: "17", attempt: 1, revision: "a".repeat(40) },
    selection: selection([article]), dispatchCount: 1, accountingDate: DATE,
    completedShards: [shard(0, workerPayloads(article))],
  });
  const record = RunRecordSchema.parse({
    run_id: `${DATE}-17`, n: 1, started_at: AT, completed_at: AT, status: "completed",
    commit_sha: "a".repeat(40), runner: "test", items_planned: 1, items_succeeded: 1,
    items_failed: 0, site_bytes: 0, site_files: 0,
  });
  const {
    run_id: _id, n: _n, status: _status, items_planned: _planned,
    items_succeeded: _succeeded, items_failed: _failed, items_skipped: _skipped,
    items_routed: _routed, items_prefiltered: _prefiltered, route_ms: _route,
    charts_drafted: _drafted, chart_evidence: _evidence, ...manifestRecord
  } = record;
  const candidate = {
    admission,
    base: {
      day: null, fragments: [], manifest: null, publishedUrlKeys: new Set<string>(), monthDays: [],
      chartPaths: new Set<string>(), scoreRows: [], healthRows: [],
    },
    assembly: {
      completedAt: AT, sourceNames: {}, verticalNames: {},
      legacyPlacement: { head_items: 20, max_desk_in_head: 5, head_no_repeat: 10 },
      deskBounds: {}, bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 },
      retentionWindowMonths: -1,
    },
    search: null,
    manifestRecord,
    signal: new AbortController().signal,
  };
  return { candidate, article };
}

test("refuses caller projections before classifying a candidate", () => {
  const { candidate } = candidateInput();
  expect(inspectVerifiedDigestCandidate(candidate, candidate.base).kind).toBe("changed");
  const withLeads = { ...candidate, assembly: { ...candidate.assembly, leads: [] } };
  expect(() => inspectVerifiedDigestCandidate(withLeads, candidate.base)).toThrow("owned by the producer");
});

test("rejects mismatched published history before claiming a run is unchanged", () => {
  const { candidate, article } = candidateInput();
  const duplicate = {
    ...candidate, base: { ...candidate.base, publishedUrlKeys: new Set([article.url_key]) },
  };
  expect(inspectVerifiedDigestCandidate(duplicate, duplicate.base).kind).toBe("unchanged");
  expect(() => inspectVerifiedDigestCandidate(duplicate, candidate.base))
    .toThrow("differs from its verified story snapshot");
});

test("rejects a mismatched edition before taking the pre-fragment path", () => {
  const { candidate, article } = candidateInput();
  const day = DigestDaySchema.parse({
    date: DATE, generated_at: AT, partial: false, items_planned: 1, items_failed: 0,
    runs: [{ n: 1, at: AT, run_id: null, completed_at: null, items_added: 1 }],
    items: [{
      item_id: article.item_id, title: article.title, source_url: article.canonical_url,
      source_id: article.feed_id, source_name: "News", summary: "An earlier report.",
      section_id: "world", tags: [], band: "medium", introduced_by_run: 1,
    }],
  });
  const legacy = { ...candidate, base: { ...candidate.base, day } };
  expect(inspectVerifiedDigestCandidate(legacy, legacy.base).kind).toBe("legacy");
  expect(() => inspectVerifiedDigestCandidate(legacy, candidate.base))
    .toThrow("differs from its verified story snapshot");
});

test("refuses different month or chart evidence on unchanged and legacy paths", () => {
  const { candidate, article } = candidateInput();
  const duplicate = {
    ...candidate, base: { ...candidate.base, publishedUrlKeys: new Set([article.url_key]) },
  };
  const day = DigestDaySchema.parse({
    date: DATE, generated_at: AT, partial: false, items_planned: 0, items_failed: 0,
    runs: [{ n: 1, at: AT, run_id: null, completed_at: null, items_added: 0 }], items: [],
  });
  const legacy = { ...candidate, base: { ...candidate.base, day } };
  for (const [held, kind] of [[duplicate, "unchanged"], [legacy, "legacy"]] as const) {
    expect(inspectVerifiedDigestCandidate(held, held.base).kind).toBe(kind);
    expect(() => inspectVerifiedDigestCandidate(held, {
      ...held.base, monthDays: [{ date: "2026-12-17", items: [] }],
    })).toThrow("differs from its verified story snapshot");
    expect(() => inspectVerifiedDigestCandidate(held, {
      ...held.base, chartPaths: new Set(["digest/2026/12/18/article-1.json"]),
    })).toThrow("differs from its verified story snapshot");
  }
});
