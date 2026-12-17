/** Do pure Markdown report projections preserve native evidence, escaping, and replay? */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectGlinerOperations } from "../src/collect-operations";
import { buildDefaultClassificationTasks } from "../src/contracts/taxonomy-tasks.schema";
import {
  EVENT_FIELDS,
  projectClassificationRequest,
  projectEntityResult,
} from "../src/project-gliner-analysis";
import {
  readClassificationSelections,
  readClassificationTasks,
  renderClassifications,
} from "../src/render-classifications";
import { renderSettingsLink } from "../src/render-configuration";
import { projectGlinerGroups, projectSpacyGroups } from "../src/render-entities";
import {
  composeReport,
  renderGlinerResults,
  renderReport,
  renderSource,
  renderSpacyResults,
} from "../src/render-report";
import { readList, readObject } from "../src/render-tables";
import {
  SUMMARY_MAX_BYTES,
  type NativeFiles,
  renderSavedReports,
  selectSummary,
} from "../src/write-reports";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const WRITE_REPORTS_CLI = resolve(TEST_DIR, "../src/write-reports.ts");

function unescapeHtml(value: string): string {
  return value
    .replaceAll(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replaceAll(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replaceAll("&quot;", "\"")
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

function span(text: string, start: number, sentence = 0): Record<string, unknown> {
  return {
    text,
    start_char: start,
    end_char: start + Array.from(text).length,
    sentence_index: sentence,
  };
}

function feature(name: string, data: unknown): Record<string, unknown> {
  return { feature: name, status: "complete", data, error: null };
}

function spacyResult(features: Record<string, unknown>[]): Record<string, unknown> {
  return {
    status: "complete",
    language: "en",
    model: {
      profile: "md",
      package: "en_core_web_md",
      model_version: "3.8.0",
      spacy_version: "3.8.18",
    },
    features,
  };
}

function spacySettings(): Record<string, unknown> {
  return {
    languages: {
      en: {
        default_profile: "md",
        default_features: ["named_entities", "important_terms"],
        profiles: { md: { package: "en_core_web_md", version: "3.8.0" } },
      },
    },
    named_entities: {
      ignore_case: true,
      label_map: {
        ORG: "organization",
        LOC: "location",
        PERSON: "person",
        PRODUCT: "product",
      },
    },
    important_terms: { max_results: 25, max_phrase_words: 3 },
  };
}

function historicalClassificationRequest(source: string): Record<string, unknown> {
  return {
    text: source,
    tasks: {
      desk: {
        labels: { second: "Second <desk>.", first: "First desk." },
        multi_label: false,
      },
      lenses: {
        labels: { "lens-a": "First lens.", "lens-b": "Second lens." },
        multi_label: true,
      },
      events: { labels: { event: "An event." }, multi_label: true },
    },
  };
}

function classificationResult(): Record<string, unknown> {
  return {
    classifications: {
      desk: [{ id: "second", score: 0.8 }],
      lenses: [
        { id: "lens-b", score: 0.25 },
        { id: "lens-a", score: 0.95 },
      ],
      events: [],
    },
  };
}

describe("Markdown report projections", () => {
  test("source preserves literal prose in a collapsed native disclosure", () => {
    const source =
      "  alpha  beta\r\n<tag> *line* | `name`\r\t\u0ba4\u0bae\u0bbf\u0bb4\u0bcd\n\n"
      + "longword".repeat(100);
    const markdown = renderSource(source);
    expect(markdown.startsWith("<details><summary><h2>Source text</h2></summary>")).toBe(true);
    expect(markdown).not.toContain("<details open");
    expect(markdown).not.toContain("<code");
    expect(markdown).not.toContain("<pre");
    expect(markdown).not.toContain("style=");
    expect(markdown).not.toContain("<tag>");
    expect(markdown).toContain("&#13;&#10;<br>");
    expect(markdown.split("<br>").length - 1).toBe(4);
    expect(markdown.split("\n").length - 1).toBe(4);
    const proseMatch = /<p>([\s\S]*)<\/p>/.exec(markdown);
    expect(proseMatch).not.toBeNull();
    const strippedBreaks = proseMatch![1]!.replaceAll("<br>", "");
    expect(unescapeHtml(strippedBreaks)).toBe(source);
  });

  test("spaCy groups sort counts, positions, and keep native case evidence", () => {
    const source = "B A A C D A a B";
    const entities = [
      { text: "D", type: "organization", occurrences: [span("D", 8)] },
      { text: "B", type: "organization", occurrences: [span("B", 14, 1), span("B", 0)] },
      { text: "C", type: "organization", occurrences: [span("C", 6)] },
      {
        text: "A",
        type: "organization",
        occurrences: [span("A", 10), span("a", 12), span("A", 4), span("A", 2)],
      },
    ];
    const before = JSON.stringify(entities);
    const groups = projectSpacyGroups(entities, source);
    const response = spacyResult([feature("named_entities", { entities })]);
    const report = unescapeHtml(
      renderSpacyResults(source, response, { spacySettings: spacySettings() }),
    );
    const rows = report.split("\n").filter(line => line.startsWith("| BA"));
    expect(rows.map(row => row.split(" | ")[1])).toEqual(["A", "B", "C", "D"]);
    expect(rows.map(row => row.split(" | ")[0])).toEqual(["| BA4", "| BA2", "| BA3", "| BA1"]);
    expect(report).toContain("| BA4 | A | 4 |");
    expect(report).toContain("a ([12, 13), sentence 0)");
    expect(report.indexOf("B ([0, 1)")).toBeLessThan(report.indexOf("B ([14, 15)"));
    expect(groups[3]?.occurrences.map(item => item.start_char)).toEqual([2, 4, 10, 12]);
    expect(groups[3]?.text).toBe("A");
    expect(JSON.stringify(entities)).toBe(before);
  });

  test("GLiNER exact text and label groups keep each score and span with escaping", () => {
    const source = "Q q Q Q";
    const mentions = [
      { text: "Q", label: "organization", score: 0, start_char: 6, end_char: 7 },
      { text: "q", label: "organization", score: 0.3, start_char: 2, end_char: 3 },
      { text: "Q", label: "person", score: 0.4, start_char: 0, end_char: 1 },
      { text: "Q", label: "organization", score: 0.5, start_char: 4, end_char: 5 },
      { text: "Q", label: "organization", score: 0.6, start_char: 0, end_char: 1 },
    ];
    const labels = ["organization", "person", "location", "extra | <type>"];
    const groups = projectGlinerGroups(mentions, source, labels);
    expect(groups.length).toBe(3);
    expect(groups[0]?.occurrences.map(item => item.score)).toEqual([0.6, 0.5, 0]);
    const escapedReport = renderGlinerResults(
      source,
      {
        result: {
          entities: Object.fromEntries(
            labels.map(label => [
              label,
              mentions
                .filter(item => item.label === label)
                .map(item => ({
                  text: item.text,
                  confidence: item.score,
                  start: item.start_char,
                  end: item.end_char,
                })),
            ]),
          ),
        },
      },
      { glinerRequest: { text: source, schema: { entities: labels } } },
    );
    expect(escapedReport).not.toContain("<type>");
    const report = unescapeHtml(escapedReport);
    expect(report).toContain("| KA1 | Q | 3 | [0, 1); score 0.6<br>[4, 5); score 0.5");
    expect(report).toContain("| KA2 | q | 1 | [2, 3); score 0.3");
    expect(report).toContain("| KB3 | Q | 1 | [0, 1); score 0.4");
    expect(report).toContain("<summary>extra | <type></summary>");
    expect(report).toContain("<summary>Locations</summary>");
    expect(report).not.toContain("sentence 0");
  });

  test("Unicode positions are codepoints and spaCy sentence indexes remain native", () => {
    const source = "\u0ba4\u0bae \u{1F600} X \u{1F600}";
    const occurrences = [span("\u{1F600}", 7, 3), span("\u{1F600}", 3, 2)];
    const response = spacyResult([
      feature("named_entities", {
        entities: [{ text: "\u{1F600}", type: "person", occurrences }],
      }),
    ]);
    const report = unescapeHtml(renderSpacyResults(source, response));
    expect(report).toContain("[3, 4), sentence 2");
    expect(report).toContain("[7, 8), sentence 3");

    const gliner = renderGlinerResults(
      source,
      {
        entities: [
          { text: "\u{1F600}", label: "person", score: 0.5, start_char: 3, end_char: 4 },
        ],
      },
      { glinerLabels: ["person"] },
    );
    expect(gliner).toContain("[3, 4); score 0.5");
    expect(gliner).not.toContain("sentence 2");
  });

  test("configuration tables format Python-spaced JSON and validate repository links", () => {
    const source = "X";
    const repository = "fixture/repository";
    const request: Record<string, unknown> = { text: source, language: "en", model_profile: "md" };
    const response = spacyResult([
      feature("important_terms", { terms: [] }),
      feature("named_entities", { entities: [] }),
    ]);
    const report = unescapeHtml(
      renderSpacyResults(source, response, {
        spacyRequest: request,
        spacySettings: spacySettings(),
        repository,
      }),
    );
    expect(report).toContain(
      '| A4 | Features (ordered) | ["important_terms", "named_entities"] (response.json) |',
    );
    const glinerReport = unescapeHtml(
      renderGlinerResults(
        source,
        { result: { entities: { person: [] } } },
        {
          glinerRequest: { text: source, schema: { entities: ["person"] } },
          glinerSettings: {
            model: { repo: "configured/model", base_url: "https://example.test" },
          },
          repository,
        },
      ),
    );
    expect(glinerReport).toContain('| J2 | Entity labels (ordered) | ["person"] (request.json) |');
    expect(glinerReport).toContain(
      '| J3 | Configured model identity | {"repo": "configured/model", "base_url": "https://example.test"} |',
    );
    expect(glinerReport).toContain("| J6 | Classification | Not requested |");
    for (const invalid of ["../repository", "fixture/../repository", "fixture/repository?query"]) {
      expect(() => renderSettingsLink(invalid)).toThrow();
    }
  });

  test("event candidates and classifications compose with unique table IDs and safe fallbacks", () => {
    const source = "A bought B. C sold D.";
    const eventRequest: Record<string, unknown> = {
      text: source,
      include_confidence: true,
      include_spans: true,
      schema: {
        entities: { person: { description: "Specific named people." } },
        structures: {
          events: {
            mode: "natural",
            anchor: "action",
            fields: EVENT_FIELDS.map((name, index) => ({
              name,
              dtype: index === 0 ? "str" : "list",
              cardinality: index === 0 ? "required_one" : "zero_or_more",
              exclusive: false,
            })),
          },
        },
      },
    };
    const makeLeaf = (word: string) => {
      const start = source.indexOf(word);
      return { text: word, confidence: 0.6, start, end: start + word.length };
    };
    const eventResponse: Record<string, unknown> = {
      result: {
        entities: { person: [makeLeaf("A"), makeLeaf("C")] },
        events: [
          {
            action: makeLeaf("bought"),
            actors: [makeLeaf("A")],
            objects: [makeLeaf("B")],
            times: [],
            places: [],
            confidence: 0.7,
          },
          {
            action: makeLeaf("sold"),
            actors: [makeLeaf("C")],
            objects: [makeLeaf("D")],
            times: [],
            places: [],
            confidence: 0.8,
          },
        ],
      },
    };
    expect(readList(projectEntityResult(eventResponse, eventRequest).events).length).toBe(2);

    const tasks = readClassificationTasks(historicalClassificationRequest(source).tasks);
    const clsRequest: Record<string, unknown> = {
      text: source,
      schema: {
        classifications: Object.entries(tasks).map(([name, task]) => ({ task: name, ...task })),
      },
    };
    const clsResponse: Record<string, unknown> = {
      result: {
        desk: { label: "second", confidence: 0.8 },
        lenses: [
          { label: "lens-b", confidence: 0.25 },
          { label: "lens-a", confidence: 0.95 },
        ],
        events: [],
      },
    };
    const spacy: NativeFiles = {
      request: { text: source, language: "en" },
      response: spacyResult([feature("named_entities", { entities: [] })]),
      settings: spacySettings(),
    };
    const gliner: NativeFiles = { request: eventRequest, response: eventResponse };
    const clsFiles: NativeFiles = { request: clsRequest, response: clsResponse };
    const reports = renderSavedReports(source, spacy, gliner, {
      classification: clsFiles,
      repository: "fixture/repository",
    });
    const section = renderClassifications(source, clsResponse, { request: clsRequest });
    expect(reports.failed).toBe(false);
    expect(reports.gliner).toContain(section.content);
    expect(reports.combined).toContain(section.content);
    expect(reports.spacy).not.toContain(section.content);
    expect(reports.gliner).toContain("analyze&#45;text&#45;gliner");
    expect(reports.gliner).toContain("single&#45;label");
    const projectedCls = projectClassificationRequest(clsRequest);
    expect(Object.keys(readClassificationTasks(projectedCls.tasks))).toEqual([
      "desk",
      "lenses",
      "events",
    ]);
    expect(reports.combined).toBe(
      renderReport(source, spacy.response ?? null, gliner.response ?? null, {
        spacyRequest: spacy.request ?? null,
        spacySettings: spacy.settings ?? null,
        glinerRequest: gliner.request ?? null,
        classification: section,
        repository: "fixture/repository",
      }),
    );
    expect(reports.spacy).toBe(
      composeReport(
        source,
        renderSpacyResults(source, spacy.response ?? null, {
          spacyRequest: spacy.request ?? null,
          spacySettings: spacy.settings ?? null,
          repository: "fixture/repository",
        }),
      ),
    );
    const ids = [...reports.combined.matchAll(/^\| ([A-Z]+\d+) \|/gm)].map(match => match[1]);
    expect(ids.length).toBe(new Set(ids).size);
    expect(ids).toContain("M1");
    expect(ids).toContain("L1");

    // Default taxonomy helper & selection validation checks.
    const defaultTasks = readClassificationTasks(
      buildDefaultClassificationTasks({
        verticals: [
          { id: "second", display_name: "Saved <desk>", definition: "Second desk." },
          { id: "first", display_name: "First", definition: "First desk." },
          { id: "draft", status: "draft", definition: "" },
        ],
        lenses: [
          { id: "lens-a", display_name: "Lens A", definition: "First lens." },
          { id: "lens-b", display_name: "Lens B", definition: "Second lens." },
          { id: "retired", status: "retired", definition: "" },
        ],
      }),
    );
    expect(Object.keys(defaultTasks)).toEqual(["vertical", "desk", "lenses"]);
    expect(Object.keys(readObject(defaultTasks.lenses?.labels))).toEqual(["lens-a", "lens-b"]);
    expect(() =>
      readClassificationSelections({ classifications: { desk: [] } }, tasks),
    ).toThrow();
  });

  test("oversize summary uses UTF-8 byte boundary and offline CLI regenerates reports", () => {
    const names = ["spacy-results-date-run-attempt", "gliner-results-date-run-attempt"] as const;
    const boundary = "a".repeat(SUMMARY_MAX_BYTES);
    expect(selectSummary(boundary, names)).toEqual([boundary, false]);
    const oversized = "a".repeat(SUMMARY_MAX_BYTES - 1) + "\u00e9";
    const [summary, failed] = selectSummary(oversized, names);
    expect(failed).toBe(true);
    expect(unescapeHtml(summary)).toContain(names[0]);
    expect(unescapeHtml(summary)).toContain(names[1]);
    expect(summary).toContain("neither report is truncated");

    const dir = mkdtempSync(join(tmpdir(), "idhazh-regen-"));
    try {
      mkdirSync(join(dir, "spacy"), { recursive: true });
      mkdirSync(join(dir, "gliner"), { recursive: true });
      writeFileSync(
        join(dir, "spacy", "request.json"),
        JSON.stringify({ text: "Regen text", language: "en" }),
      );
      writeFileSync(
        join(dir, "spacy", "response.json"),
        JSON.stringify(spacyResult([feature("sentences", { sentences: [span("Regen text", 0)] })])),
      );
      writeFileSync(
        join(dir, "gliner", "request.json"),
        JSON.stringify({ text: "Regen text", schema: { entities: ["person"] } }),
      );
      writeFileSync(
        join(dir, "gliner", "response.json"),
        JSON.stringify({ result: { entities: { person: [] } } }),
      );

      const completed = spawnSync(process.execPath, ["run", WRITE_REPORTS_CLI, dir], {
        env: { ...process.env, GITHUB_REPOSITORY: "fixture/repository" },
        encoding: "utf8",
      });
      expect(completed.status).toBe(0);
      expect(readFileSync(join(dir, "spacy", "report.md"), "utf8")).toContain("Status: complete.");
      expect(readFileSync(join(dir, "gliner", "report.md"), "utf8")).toContain("Status: complete.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("concurrent GLiNER operation collector starts both before awaiting and finishes both on error", async () => {
    let nerStarted = false;
    let clsStarted = false;
    let releaseBoth!: () => void;
    const gate = new Promise<void>(resolveGate => {
      releaseBoth = resolveGate;
    });
    const maybeRelease = () => {
      if (nerStarted && clsStarted) releaseBoth();
    };
    const [ner, cls] = await collectGlinerOperations(
      (async () => {
        nerStarted = true;
        maybeRelease();
        await gate;
        return { error: "NER failed." };
      })(),
      (async () => {
        clsStarted = true;
        maybeRelease();
        await gate;
        return { result: classificationResult() };
      })(),
    );
    expect(ner).toEqual({ error: "NER failed." });
    expect(cls).toEqual({ result: classificationResult() });

    let siblingFinished = false;
    await expect(
      collectGlinerOperations(
        (async () => {
          throw new Error("Unexpected failure");
        })(),
        (async () => {
          await new Promise(resolveTick => setTimeout(resolveTick, 10));
          siblingFinished = true;
          return { result: classificationResult() };
        })(),
      ),
    ).rejects.toThrow("Unexpected failure");
    expect(siblingFinished).toBe(true);
  });
});
