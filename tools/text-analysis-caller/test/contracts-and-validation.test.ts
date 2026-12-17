/** Do caller, taxonomy, settings, and result contracts enforce strict compatibility and bounds? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CALLER_SETTINGS_VERSION,
  CallerSettingsSchema,
  EVENT_FIELDS,
  PREVIOUS_CALLER_SETTINGS_VERSION,
  callerSettingsJsonSchema,
  loadCallerSettings,
} from "../src/contracts/caller-settings.schema";
import {
  dispatchInputsJsonSchema,
  readDispatchInputs,
} from "../src/contracts/dispatch-inputs.schema";
import {
  GLINER_SETTINGS_VERSION,
  GlinerAnalyzeRequestSchema,
  GlinerServiceSettingsSchema,
  INITIAL_GLINER_API_VERSION,
  PREVIOUS_GLINER_SETTINGS_VERSION,
  validateGlinerAnalysisResults,
} from "../src/contracts/gliner-wire.schema";
import { SpacyServiceSettingsSchema } from "../src/contracts/spacy-wire.schema";
import {
  TaxonomyConfigSchema,
  buildDefaultClassificationTasks,
  loadDefaultClassificationTasks,
  taxonomyConfigJsonSchema,
} from "../src/contracts/taxonomy-tasks.schema";
import { glinerLabels } from "../src/collect-results";
import { eventStructure, projectEntityRequest } from "../src/project-gliner-analysis";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("Contract validation and compatibility", () => {
  test("committed settings and caller configuration validate and export JSON Schema", () => {
    const spacyRaw: unknown = JSON.parse(
      readFileSync(join(ROOT, "config/text-analysis/settings.json"), "utf8"),
    );
    const spacy = SpacyServiceSettingsSchema.parse(spacyRaw);
    const labels = glinerLabels(spacy);
    const caller = loadCallerSettings(ROOT, labels);

    expect(caller.version).toBe(CALLER_SETTINGS_VERSION);
    expect(Object.keys(caller.schema.entities)).toEqual(labels);
    expect(caller.include_confidence).toBe(true);
    expect(caller.include_spans).toBe(true);
    expect(caller.schema.structures?.events.fields.map(field => field.name)).toEqual([
      ...EVENT_FIELDS,
    ]);

    const wire = {
      text: "a",
      schema: caller.schema,
      include_confidence: caller.include_confidence,
      include_spans: caller.include_spans,
    };
    const parsedReq = GlinerAnalyzeRequestSchema.parse(wire);
    expect(projectEntityRequest(parsedReq as unknown as Record<string, unknown>).labels).toEqual(
      labels,
    );
    expect(eventStructure(parsedReq as unknown as Record<string, unknown>)).not.toBeNull();

    expect(() => loadCallerSettings(ROOT, [...labels].reverse())).toThrow(
      /presentation offering/,
    );

    const callerSchemaJson = callerSettingsJsonSchema();
    expect(callerSchemaJson.version).toBe(CALLER_SETTINGS_VERSION);
    expect(typeof callerSchemaJson.readCompatibility).toBe("string");

    // 2026-11-10 caller configuration remains readable unchanged.
    const previousCaller = {
      version: PREVIOUS_CALLER_SETTINGS_VERSION,
      changelog: [
        { version: PREVIOUS_CALLER_SETTINGS_VERSION, change: "Initial caller config." },
      ],
      schema: { entities: caller.schema.entities },
      include_confidence: false,
      include_spans: false,
    };
    const parsedPrevious = CallerSettingsSchema.parse(previousCaller);
    expect(parsedPrevious.schema.structures).toBeUndefined();
    expect(parsedPrevious.include_confidence).toBe(false);
    expect(parsedPrevious.include_spans).toBe(false);

    for (const malformed of [
      { ...previousCaller, version: INITIAL_GLINER_API_VERSION },
      { ...previousCaller, include_confidence: 1 },
      { ...previousCaller, include_spans: "true" },
      { ...previousCaller, extra: true },
      { ...previousCaller, schema: { entities: ["person"] } },
    ]) {
      expect(CallerSettingsSchema.safeParse(malformed).success).toBe(false);
    }
  });

  test("GLiNER settings enforce 2026-12-17 listener and preserve 2026-11-10 and 2026-11-08", () => {
    const raw = JSON.parse(
      readFileSync(join(ROOT, "config/text-analysis/gliner/settings.json"), "utf8"),
    ) as Record<string, unknown>;
    const current = GlinerServiceSettingsSchema.parse(raw);
    expect(current.version).toBe(GLINER_SETTINGS_VERSION);
    expect(current.listener.host).toBe("127.0.0.1");
    expect(current.listener.port).toBe(3021);

    const { listener: _omitted, ...withoutListener } = raw;
    expect(GlinerServiceSettingsSchema.safeParse(withoutListener).success).toBe(false);

    const v20261110 = {
      ...withoutListener,
      version: PREVIOUS_GLINER_SETTINGS_VERSION,
      changelog: [{ version: PREVIOUS_GLINER_SETTINGS_VERSION, change: "Entity controls." }],
    };
    const parsed1110 = GlinerServiceSettingsSchema.parse(v20261110);
    expect(parsed1110.listener.port).toBe(3021);
    expect(parsed1110.entity_confidence_threshold).toBe(0.8);
    expect(parsed1110.overlap_policy).toBe("disallow");
    expect(
      GlinerServiceSettingsSchema.safeParse({ ...v20261110, listener: raw.listener }).success,
    ).toBe(false);

    const {
      entity_confidence_threshold: _t,
      overlap_policy: _o,
      ...withoutEntityControls
    } = withoutListener;
    const v20261108 = {
      ...withoutEntityControls,
      version: INITIAL_GLINER_API_VERSION,
      changelog: [{ version: INITIAL_GLINER_API_VERSION, change: "Initial settings." }],
    };
    const parsed1108 = GlinerServiceSettingsSchema.parse(v20261108);
    expect(parsed1108.listener.port).toBe(3021);
    expect(parsed1108.entity_confidence_threshold).toBe(0.5);
    expect(parsed1108.overlap_policy).toBeNull();
    expect(
      GlinerServiceSettingsSchema.safeParse({
        ...v20261108,
        entity_confidence_threshold: 0.8,
      }).success,
    ).toBe(false);
  });

  test("taxonomy schema validates committed sections/tags and historical verticals/lenses", () => {
    const tasks = loadDefaultClassificationTasks(ROOT);
    expect(Object.keys(tasks)).toEqual(["vertical", "desk", "lenses"]);
    expect(tasks.vertical?.multi_label).toBe(false);
    expect(tasks.desk).toEqual(tasks.vertical);
    expect(tasks.lenses?.multi_label).toBe(true);
    expect(Object.keys(tasks.lenses?.labels ?? {})).not.toContain("climate");
    expect(Object.keys(tasks.lenses?.labels ?? {})).not.toContain("ai-roi");

    const schemaJson = taxonomyConfigJsonSchema();
    expect(schemaJson.version).toBe("2026-12-17");

    const historical = {
      version: "2026-11-28",
      verticals: [{ id: "ai", display_name: "AI", definition: "AI stories." }],
      lenses: [{ id: "chips", display_name: "Chips", definition: "Chip stories." }],
      events: [{ id: "release", display_name: "Release", definition: "Launches." }],
    };
    expect(TaxonomyConfigSchema.safeParse(historical).success).toBe(true);
    expect(
      TaxonomyConfigSchema.safeParse({
        ...historical,
        sections: historical.verticals,
      }).success,
    ).toBe(false);
    expect(() =>
      buildDefaultClassificationTasks({
        sections: historical.verticals,
        verticals: historical.verticals,
        lenses: historical.lenses,
      }),
    ).toThrow();
  });

  test("dispatch inputs validate webhook payloads and reject blank text or unknown modes", () => {
    expect(dispatchInputsJsonSchema().version).toBe("2026-12-17");
    const valid = readDispatchInputs(
      {
        inputs: { text: "  Article prose  ", profile: "lg", feature_mode: "default" },
        ref: "refs/heads/main",
        repository: { full_name: "fixture/repo" },
      },
      { TEXT_ANALYSIS_PROFILE: "lg", TEXT_ANALYSIS_FEATURE_MODE: "all" },
    );
    expect(valid).toEqual({
      text: "  Article prose  ",
      profile: "lg",
      feature_mode: "all",
      classification_tasks: "",
    });
    expect(() =>
      readDispatchInputs({ inputs: { text: "   " } }, {
        TEXT_ANALYSIS_PROFILE: "lg",
        TEXT_ANALYSIS_FEATURE_MODE: "default",
      }),
    ).toThrow();
    expect(() =>
      readDispatchInputs({ inputs: { text: "ok" } }, {
        TEXT_ANALYSIS_PROFILE: "xl",
        TEXT_ANALYSIS_FEATURE_MODE: "default",
      }),
    ).toThrow();
  });

  test("validateGlinerAnalysisResults enforces all 4 leaf profiles and astral codepoints", () => {
    const source = "a \u{1F600} b";
    for (const includeConfidence of [false, true]) {
      for (const includeSpans of [false, true]) {
        const makeLeaf = (text: string, start: number, len: number): unknown => {
          if (!includeConfidence && !includeSpans) return text;
          const obj: Record<string, unknown> = { text };
          if (includeConfidence) obj.confidence = 0.6;
          if (includeSpans) {
            obj.start = start;
            obj.end = start + len;
          }
          return obj;
        };
        const request = GlinerAnalyzeRequestSchema.parse({
          text: source,
          include_confidence: includeConfidence,
          include_spans: includeSpans,
          schema: {
            entities: { mention: { dtype: "str" }, missing: { dtype: "str" } },
            entity_attributes: { kind: { labels: ["id"], applies_to: ["mention"] } },
            classifications: [{ task: "task", labels: ["id"] }],
            structures: {
              item: {
                fields: [
                  { name: "actor", dtype: "str" },
                  { name: "related", dtype: "list" },
                  { name: "choice", dtype: "list", choices: ["selected"] },
                  { name: "optional", dtype: "str" },
                ],
              },
            },
            relations: ["links"],
          },
        });
        const emojiLeaf = makeLeaf("\u{1F600}", 2, 1);
        const entityBase = typeof emojiLeaf === "object" && emojiLeaf !== null
          ? (emojiLeaf as Record<string, unknown>)
          : { text: emojiLeaf };
        const choice = includeConfidence ? { text: "selected", confidence: 0.6 } : "selected";
        const record = {
          actor: emojiLeaf,
          related: [makeLeaf("b", 4, 1)],
          choice: [choice],
          optional: null,
        };
        const native = {
          entities: {
            mention: { ...entityBase, kind: { label: "id", confidence: 0.7 } },
            missing: null,
          },
          task: includeConfidence ? { label: "id", confidence: 0.7 } : "id",
          item: [record],
          relation_extraction: {
            links: [{ head: emojiLeaf, tail: makeLeaf("b", 4, 1), confidence: 0.9 }],
          },
        };
        expect(validateGlinerAnalysisResults(native, request)).toEqual({ result: native });
        expect(() =>
          validateGlinerAnalysisResults({ ...native, task: "unknown" }, request),
        ).toThrow();
        expect(() =>
          validateGlinerAnalysisResults(
            { ...native, item: [{ ...record, choice: [choice, choice] }] },
            request,
          ),
        ).toThrow();
        expect(() =>
          validateGlinerAnalysisResults(
            { ...native, item: [{ ...record, actor: makeLeaf("absent", 0, 6) }] },
            request,
          ),
        ).toThrow();
      }
    }
  });
});
