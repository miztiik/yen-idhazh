/** Do spaCy report projections preserve native evidence, escaping, and replay? */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderSettingsLink } from "../src/render-configuration";
import { projectSpacyGroups } from "../src/render-entities";
import {
  composeReport,
  renderReport,
  renderSource,
  renderSpacyResults,
} from "../src/render-report";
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

  test("spaCy groups sort counts and positions while retaining native case evidence", () => {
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

  test("spaCy positions use Unicode codepoints and retain native sentence indexes", () => {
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
  });

  test("configuration tables format JSON and validate repository links", () => {
    const source = "X";
    const repository = "fixture/repository";
    const request: Record<string, unknown> = {
      text: source,
      language: "en",
      model_profile: "md",
    };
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
    expect(report).toContain(
      "/fixture/repository/blob/main/config/text-analysis/settings.json",
    );
    for (const invalid of ["../repository", "fixture/../repository", "fixture/repository?query"]) {
      expect(() => renderSettingsLink(invalid)).toThrow();
    }
  });

  test("saved reports compose once and degrade invalid provider evidence safely", () => {
    const source = "A bought B.";
    const spacy: NativeFiles = {
      request: { text: source, language: "en" },
      response: spacyResult([feature("named_entities", { entities: [] })]),
      settings: spacySettings(),
    };
    const reports = renderSavedReports(source, spacy, {
      repository: "fixture/repository",
    });
    expect(reports.failed).toBe(false);
    expect(reports.report).toBe(
      renderReport(source, spacy.response ?? null, {
        spacyRequest: spacy.request ?? null,
        spacySettings: spacy.settings ?? null,
        repository: "fixture/repository",
      }),
    );
    expect(reports.report).toBe(
      composeReport(
        source,
        renderSpacyResults(source, spacy.response ?? null, {
          spacyRequest: spacy.request ?? null,
          spacySettings: spacy.settings ?? null,
          repository: "fixture/repository",
        }),
      ),
    );
    const degraded = renderSavedReports(source, {
      ...spacy,
      response: { unexpected: true },
    }, { repository: "fixture/repository" });
    expect(degraded.failed).toBe(true);
    expect(degraded.report).toContain("saved spaCy evidence is invalid");
  });

  test("oversize summary uses the UTF-8 byte boundary and the CLI regenerates one report", () => {
    const artifactName = "spacy-results-date-run-attempt";
    const boundary = "a".repeat(SUMMARY_MAX_BYTES);
    expect(selectSummary(boundary, artifactName)).toEqual([boundary, false]);
    const oversized = "a".repeat(SUMMARY_MAX_BYTES - 1) + "\u00e9";
    const [summary, failed] = selectSummary(oversized, artifactName);
    expect(failed).toBe(true);
    expect(unescapeHtml(summary)).toContain(artifactName);
    expect(summary).toContain("not truncated");

    const dir = mkdtempSync(join(tmpdir(), "idhazh-regen-"));
    try {
      mkdirSync(join(dir, "spacy"), { recursive: true });
      writeFileSync(
        join(dir, "spacy", "request.json"),
        JSON.stringify({ text: "Regen text", language: "en" }),
      );
      writeFileSync(
        join(dir, "spacy", "response.json"),
        JSON.stringify(spacyResult([feature("sentences", { sentences: [span("Regen text", 0)] })])),
      );

      const completed = spawnSync(process.execPath, ["run", WRITE_REPORTS_CLI, dir], {
        env: { ...process.env, GITHUB_REPOSITORY: "fixture/repository" },
        encoding: "utf8",
      });
      expect(completed.status).toBe(0);
      expect(readFileSync(join(dir, "spacy", "report.md"), "utf8")).toContain(
        "Status: complete.",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
