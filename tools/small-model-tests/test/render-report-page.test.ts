import { describe, expect, test } from "bun:test";
import type { Answer, ArticleSet, ShardResult, TestSettings } from "../src/declare-test-contracts";
import { renderReportPage } from "../src/render-report-page";

const settings = { excerpt_chars: 20, model_names: { small: "Small", prod: "Prod" } } as unknown as TestSettings;

const answer = (value: Record<string, unknown> | null, reply = "{}"): Answer => ({
  article_id: "a1", source: "digest", title: "<script>x</script>", input_chars: 20, reply, answer: value,
  wall_ms: 1_500, elapsed_ms: 2_000, finish_reason: value ? "stop" : "length", usage: null, timings: null, error: null,
});

const shard = (task: ShardResult["task"], answered: Answer): ShardResult => ({
  version: "2026-12-25", task, run_id: "1", attempt: 1, git_sha: "0123456789", measured_at: "2026-12-25T10:00:00Z",
  system_prompt: "Be brief.", host: null,
  models: [{
    preset: "small", readiness: null, peak_memory_bytes: null, error: null, answers: [answered],
  }],
});

const set: ArticleSet = {
  version: "2026-12-25", digest_run_id: "9",
  articles: [{
    id: "a1", source: "digest", title: "<script>x</script>", text: "Opening words here.\nThe ending nobody may republish.",
    url: "https://example.org/a", publisher: "example", published_at: "2026-12-25T08:00:00Z", length_line: null,
    reference: {
      model_id: "prod", title: "<b>Prod title</b>", summary: "Prod summary.", stances: { axis: "not-applicable" }, tags: [],
      prompt: "[article text]", summary_ms: 80_000, decode_tokens_per_s: 6, cpu_model: "cpu", peak_memory_bytes: 6e9,
    },
  }],
};

const render = (results: ShardResult[], fullText = false) => renderReportPage({
  results, set, settings, labels: { axis: "Direction", "not-applicable": "none", right: "Right" },
  missing: ["tags"], links: null, fullText, reportId: "20261225-1", inlineCss: fullText ? ".tokens{}" : null,
});

describe("report page", () => {
  const results = [
    shard("summarize", answer(null, `{"title":"T` + " ".repeat(30))),
    shard("stance", answer({ stances: { axis: "right" } })),
  ];

  test("shows every reply as text, never as markup, under its report number", () => {
    const page = render(results);
    expect(page).not.toContain("<script>");
    expect(page).not.toContain("<b>Prod");
    expect(page).toContain("default-src 'none'");
    expect(page).toContain("Report 20261225-1");
    // The site build stages the stylesheets one level up; the policy has to let them and the font load.
    expect(page).toContain('<link rel="stylesheet" href="../tokens.css"><link rel="stylesheet" href="../frame.css"><link rel="stylesheet" href="../site-bar.css">');
    expect(page).toContain("style-src 'self'");
    expect(page).toContain("font-src 'self'");
    // The site build swaps in the site's menu and theme switch where it finds these two.
    expect(page).toContain('<nav id="site-menu"');
    expect(page).toContain(`content="default-src 'none';`);
  });

  test("publishes an excerpt; the download keeps the whole article and its own styles", () => {
    expect(render(results)).not.toContain("nobody may republish");
    const full = render(results, true);
    expect(full).toContain("<p>The ending nobody may republish.</p>");
    expect(full).toContain("<style>.tokens{}</style>");
    expect(full).not.toContain('href="../tokens.css"');
  });

  test("marks a stance unlike production's and explains a failed reply", () => {
    const page = render(results);
    expect(page).toContain('<td class="differs m0">Right <span class="chip">differs</span></td>');
    expect(page).toContain("The one difference: Small picked a side, Prod picked none.");
    expect(page).toContain("cut off at the reply length limit");
    expect(page).toContain("[30 blank characters]");
    expect(page).toContain("No result for: Tags.");
  });
});
