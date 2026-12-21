import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "bun:test";
import {
  FEED_PROBE_SAMPLE_DEFAULT,
  FEED_PROBE_VERSION,
  FeedIngestConfigSchema,
  FeedProbeResultSchema,
} from "@idhazh/common-contracts";
import type {
  HarvestTransport,
  TransportResponse,
  TransportRequest,
} from "@idhazh/feed-ingest-plan/transport";
import { HttpResponseEvidenceSchema } from "@idhazh/common-contracts";
import { probeFeed } from "../src/feed-probe";
import { runFeedProbeCli } from "../src/cli";
import { parseFeedProbeCliArguments } from "../src/cli-options";
import {
  FeedProbeReportSchema,
  buildFeedProbeReport,
} from "../src/feed-probe-report";
import type { FeedProbeOptions } from "../src/feed-probe";
import {
  normalizeFeedUrl,
  parseSourceCatalog,
  resolveFeedProbeTargets,
} from "../src/source-selection";
import {
  defaultTraceRelativePath,
  resolveSafeArtifactPath,
} from "../src/cli-artifacts";

const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));

async function fixtureText(relativeName: string): Promise<string> {
  return Bun.file(new URL(`./fixtures/${relativeName}`, import.meta.url)).text();
}

async function existingFeedFixture(relativeName: string): Promise<string> {
  return Bun.file(new URL(`../../../tests/fixtures/feed-probe/${relativeName}`, import.meta.url)).text();
}

async function sourceCatalog(): Promise<unknown> {
  return JSON.parse(await fixtureText("sources.json"));
}

type RecordedRoute = {
  status: number;
  body: string;
  location?: string | null;
};

class RecordedFeedTransport implements HarvestTransport {
  readonly requests: TransportRequest[] = [];
  constructor(private readonly routes: ReadonlyMap<string, RecordedRoute>) {}

  async request(input: TransportRequest): Promise<TransportResponse> {
    this.requests.push(input);
    const route = this.routes.get(input.url.href);
    if (route === undefined) throw new Error(`Missing recorded response for ${input.url.href}; network is not permitted`);
    return {
      status: route.status,
      body: route.body,
      location: route.location ?? null,
      evidence: HttpResponseEvidenceSchema.parse({
        content_type: null, decoded_bytes: Buffer.byteLength(route.body), declared_content_length: null,
        selected_headers: {}, headers_truncated: [], request_profile: input.profile.browser,
      }),
    };
  }
}

async function recordedBoundary(routes: Record<string, RecordedRoute>) {
  return {
    transport: new RecordedFeedTransport(new Map(Object.entries(routes))),
  };
}

async function probeWithRecordedTransport(
  request: unknown,
  options: FeedProbeOptions,
  boundary: Awaited<ReturnType<typeof recordedBoundary>>,
) {
  const config = FeedIngestConfigSchema.parse(await Bun.file(new URL(
    "../../../config/feed-ingest-plan.json", import.meta.url,
  )).json());
  return probeFeed(request, {
    ...options,
    harvest: {
      ...config.harvest,
      request_pacing: {
        ...config.harvest.request_pacing,
        domain_delay_ms: 0,
        publisher_delay_ms: 0,
        jitter_ms: 0,
      },
    },
    boundary,
  });
}

async function removeNamedFile(relativePath: string): Promise<void> {
  try {
    await unlink(join(repositoryRoot, relativePath));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

test("CLI arguments apply defaults and bounded article counts", () => {
  const parsed = parseFeedProbeCliArguments([
    "--articles", "4",
    "--report", "backend/var/probes/report.jsonl",
    "--trace", "backend/var/probes/trace.jsonl",
    "--log-level", "debug",
    "--json-lines",
    "https://fixture.test/feed.xml",
  ]);
  expect(parsed.kind).toBe("options");
  if (parsed.kind !== "options") return;
  expect(parsed.options.articles).toBe(4);
  expect(parsed.options.report).toBe("backend/var/probes/report.jsonl");
  expect(parsed.options.trace).toBe("backend/var/probes/trace.jsonl");
  expect(parsed.options.logLevel).toBe("DEBUG");
  expect(parsed.options.jsonLines).toBe(true);
  expect(parsed.options.urls).toEqual(["https://fixture.test/feed.xml"]);

  const defaults = parseFeedProbeCliArguments(["https://fixture.test/feed.xml"]);
  expect(defaults.kind).toBe("options");
  if (defaults.kind === "options") {
    expect(defaults.options.articles).toBe(FEED_PROBE_SAMPLE_DEFAULT);
  }
  expect(parseFeedProbeCliArguments(["--articles", "11", "https://fixture.test/feed.xml"]).kind).toBe("error");
});

test("strict machine report uses the core version and no article text", () => {
  const result = FeedProbeResultSchema.parse({
    verdict: "pass",
    passed: true,
    paywall_confirmed: false,
    sample_count: 1,
    readable_count: 1,
    paywall_sample_count: 0,
    paywall_evidence: "none",
    failure_code: null,
    diagnostics: null,
    warnings: [],
    samples: [{
      readable: true,
      dated: true,
      paywall: false,
      paywall_evidence: "none",
      diagnostics: null,
    }],
  });
  const report = buildFeedProbeReport(
    "fixture-feed",
    "https://fixture.test/feed.xml",
    result,
    12,
  );
  expect(FeedProbeReportSchema.safeParse(report).success).toBe(true);
  expect(report.version).toBe(FEED_PROBE_VERSION);
  expect(JSON.stringify(report)).not.toContain("<html");
  expect(JSON.stringify(report)).not.toContain("article_text");
});

test("URL mode rejects normalized catalog duplicates before probing", async () => {
  let probeCalls = 0;
  const stdout: string[] = [];
  const stderr: string[] = [];
  const exit = await runFeedProbeCli(
    ["https://www.fixture.test/feed.xml/"],
    {
      repoRoot: repositoryRoot,
      loadSourceCatalog: sourceCatalog,
      probe: async () => {
        probeCalls += 1;
        throw new Error("network transport must not run");
      },
      stdout: line => stdout.push(line),
      stderr: line => stderr.push(line),
    },
  );
  expect(exit).toBe(2);
  expect(probeCalls).toBe(0);
  expect(stderr.join("\n")).toContain("Duplicate catalog target");
});

test("source selection preserves identity and refuses a retired feed in active-list mode", async () => {
  const parsed = parseFeedProbeCliArguments([
    "--from-config", "feeds",
    "--id", "alpha-ai",
  ]);
  expect(parsed.kind).toBe("options");
  if (parsed.kind !== "options") return;
  const targets = await resolveFeedProbeTargets(parsed.options, sourceCatalog);
  expect(targets).toEqual([{
    feed_id: "alpha-ai",
    publisher_id: "alpha-publisher",
    url: "https://fixture.test/feed.xml",
    status: "active",
  }]);

  const retired = parseFeedProbeCliArguments(["--from-config", "retired", "--id", "legacy-india"]);
  expect(retired.kind).toBe("options");
  if (retired.kind !== "options") return;
  const retiredTargets = await resolveFeedProbeTargets(retired.options, sourceCatalog);
  expect(retiredTargets[0]?.feed_id).toBe("legacy-india");
  await expect(resolveFeedProbeTargets({ ...retired.options, fromConfig: "feeds" }, sourceCatalog))
    .rejects.toThrow("No targets matched");

  const noTargets = parseFeedProbeCliArguments([]);
  expect(noTargets.kind).toBe("options");
  if (noTargets.kind !== "options") return;
  await expect(resolveFeedProbeTargets(noTargets.options, sourceCatalog))
    .rejects.toThrow("No feed targets were provided");
});

test("normalized URL duplicate detection is stable", () => {
  expect(normalizeFeedUrl("https://www.example.com/feed.xml/"))
    .toBe("https://example.com/feed.xml");
  expect(normalizeFeedUrl("https://example.com/feed.xml?b=2&a=1"))
    .toBe("https://example.com/feed.xml?a=1&b=2");
});

test("URL mode refuses an address whose derived source ID names a catalog feed", async () => {
  const catalog = async () => ({
    feeds: [{ id: "thevccorner", url: "https://example.org/feed", status: "active" }],
  });
  const resolve = (url: string) => {
    const parsed = parseFeedProbeCliArguments([url]);
    if (parsed.kind !== "options") throw new Error(`arguments refused: ${url}`);
    return resolveFeedProbeTargets(parsed.options, catalog);
  };
  await expect(resolve("https://thevccorner.com/rss.xml"))
    .rejects.toThrow("Duplicate catalog target: thevccorner");
  const [fresh] = await resolve("https://new.example.org/feed");
  expect(fresh?.status).toBe("draft");
});

test("catalog validation preserves defaults, classifications, lifecycle, bounds and duplicates", async () => {
  const entry = { id: "recorded-feed", url: "https://feed.example/rss", status: "active" } as const;
  expect(parseSourceCatalog({ feeds: [entry] }).sources).toEqual([{
    ...entry, added_on: null, publisher_id: null,
    retired_on: null, retirement_reason: null, tier: 1, title: "Configured feed", weight: 1,
  }]);
  const classified = { ...entry, tier: 3, weight: 0, publisher_id: "recorded-publisher" };
  const retired = { ...entry, id: "retired-feed", url: "https://retired.example/rss", status: "retired" };
  expect(parseSourceCatalog({ feeds: [classified], retired: [retired] }).sources)
    .toMatchObject([classified, retired]);
  expect(parseSourceCatalog(await sourceCatalog()).sources.map(source => source.tier)).toEqual([1, 2, 2]);
  for (const patch of [
    { tier: 0 }, { tier: 1.5 }, { tier: null }, { weight: -1 }, { weight: 1.1 },
    { weight: Infinity }, { title: "" }, { id: "bad_ID" }, { publisher_id: "" },
    { status: "retired" }, { status: "resting" }, { added_on: "yesterday" },
    { url: "https://user:pass@feed.example/rss" }, { url: "ftp://feed.example/rss" },
  ]) expect(() => parseSourceCatalog({ feeds: [{ ...entry, ...patch }] })).toThrow();
  expect(() => parseSourceCatalog({ retired: [entry] })).toThrow("must use retired status");
  expect(() => parseSourceCatalog({ feeds: [entry, entry] })).toThrow("Duplicate catalog source ID");
  expect(() => parseSourceCatalog({ feeds: [
    entry, { ...entry, id: "another-feed", url: "https://www.feed.example/rss/" },
  ] })).toThrow("Duplicate catalog feed URL");
  expect(() => parseSourceCatalog({ feeds: [entry], retired: [{ ...retired, id: entry.id }] }))
    .toThrow("Duplicate catalog source ID");
});

test("safe report and trace paths stay relative and inside the repository", () => {
  const trace = resolveSafeArtifactPath(
    repositoryRoot,
    "backend/var/probes/cli-test.jsonl",
    new Date("2026-10-28T22:00:00Z"),
  );
  expect(trace.relative).toBe("backend/var/probes/cli-test.jsonl");
  expect(defaultTraceRelativePath(new Date("2026-10-28T22:00:00Z")))
    .toBe("backend/var/probes/2026-10-28T22-00-00Z.jsonl");
  expect(() => resolveSafeArtifactPath(repositoryRoot, "../outside.jsonl"))
    .toThrow("relative POSIX");
  expect(() => resolveSafeArtifactPath(repositoryRoot, "frontend/public/report.jsonl"))
    .toThrow("Artifact path would write");
  expect(() => resolveSafeArtifactPath(repositoryRoot, "backend/var/probes/report.txt"))
    .toThrow(".jsonl");
});

test("real core pass and report exit zero with recorded transport", async () => {
  const feed = await existingFeedFixture("feed.xml");
  const article = await existingFeedFixture("readable-article.html");
  const boundary = await recordedBoundary({
    "https://fixture.test/feed.xml": { status: 200, body: feed },
    "https://fixture.test/article-one": { status: 200, body: article },
    "https://fixture.test/article-two": { status: 200, body: article },
    "https://fixture.test/article-three": { status: 200, body: article },
  });
  const traceRelative = "backend/var/probes/cli-pass-test.jsonl";
  const reportRelative = "backend/var/probes/cli-pass-test-report.jsonl";

  try {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const exit = await runFeedProbeCli(
      [
        "--articles", "3",
        "--from-config", "feeds",
        "--id", "alpha-ai",
        "--trace", traceRelative,
        "--report", reportRelative,
        "--json",
      ],
      {
        repoRoot: repositoryRoot,
        loadSourceCatalog: sourceCatalog,
        probe: async (request, options) => probeWithRecordedTransport(request, options ?? {}, boundary),
        stdout: line => stdout.push(line),
        stderr: line => stderr.push(line),
      },
    );
    expect(exit).toBe(0);
    expect(stderr.join("\n")).toContain("failed/total: 0/1");
    expect(stdout).toHaveLength(1);
    const summary = JSON.parse(stdout[0]!);
    expect(summary.total).toBe(1);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(0);

    const reportText = await Bun.file(join(repositoryRoot, reportRelative)).text();
    const lines = reportText.trim().split("\n");
    expect(lines.length).toBe(1);
    const report = JSON.parse(lines[0]!);
    expect(FeedProbeReportSchema.safeParse(report).success).toBe(true);
    expect(report.passed).toBe(true);
    expect(reportText).not.toContain("<html");
    expect(reportText).not.toContain("A readable fixture article");
    expect(reportText).not.toContain('"robots');
    expect(boundary.transport.requests.map(request => request.url.href)).toEqual([
      "https://fixture.test/feed.xml", "https://fixture.test/article-one",
      "https://fixture.test/article-two", "https://fixture.test/article-three",
    ]);
  } finally {
    await removeNamedFile(traceRelative);
    await removeNamedFile(reportRelative);
  }
});

test("real core feed failure returns exit one with a body-free trace", async () => {
  const boundary = await recordedBoundary({
    "https://fail-fixture.test/feed.xml": { status: 404, body: "" },
  });
  const traceRelative = "backend/var/probes/cli-fail-test.jsonl";

  try {
    const stderr: string[] = [];
    const exit = await runFeedProbeCli(
      ["--articles", "1", "--trace", traceRelative, "https://fail-fixture.test/feed.xml"],
      {
        repoRoot: repositoryRoot,
        loadSourceCatalog: sourceCatalog,
        probe: async request => probeFeed(request, { boundary }),
        stdout: () => {},
        stderr: line => stderr.push(line),
      },
    );
    expect(exit).toBe(1);
    expect(boundary.transport.requests.map(request => request.url.href)).toEqual(["https://fail-fixture.test/feed.xml"]);
    expect(stderr.join("\n")).toContain("failed/total: 1/1");
    const traceText = await Bun.file(join(repositoryRoot, traceRelative)).text();
    const report = JSON.parse(traceText.trim());
    expect(FeedProbeReportSchema.safeParse(report).success).toBe(true);
    expect(report.passed).toBe(false);
    expect(report.verdict).toBe("feed_failure");
    expect(traceText).not.toContain("<html");
    expect(traceText).not.toContain("article_text");
  } finally {
    await removeNamedFile(traceRelative);
  }
});
