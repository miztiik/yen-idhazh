import { expect, test } from "bun:test";
import type { ShardResult, TestSettings } from "../src/declare-test-contracts";
import { renderReportPage } from "../src/render-report-page";

const settings = { engine_benchmark: null } as TestSettings;

test("the report page shows every task's replies as text, never as markup", () => {
  const result: ShardResult = {
    version: "2026-12-25", task: "summarize", run_id: "1", attempt: 1, git_sha: "0123456789", measured_at: "2026-12-25T10:00:00Z",
    system_prompt: "", host: null,
    models: [{
      preset: "models/x.json", readiness: null, engine_speed: null, peak_memory_bytes: null, error: null,
      answers: [{
        article_id: "operator-article", source: "operator", title: "<script>x</script>", input_chars: 20,
        reply: "{}", answer: { title: "<img src=x onerror=y>", summary: "First.\n\nSecond <b>bold</b>." },
        wall_ms: 1_500, elapsed_ms: null, finish_reason: "length", usage: null, timings: null, error: null,
      }],
    }],
  };
  const page = renderReportPage([result], { settings, missing: ["tags"], links: null });
  expect(page).not.toContain("<script>");
  expect(page).not.toContain("<img");
  expect(page).toContain("<p>Second &lt;b&gt;bold&lt;/b&gt;.</p>");
  expect(page).toContain("No result from: tags.");
  expect(page).toContain("cut at the token limit");
  expect(page).toContain("default-src 'none'");
  // The site build stages the tokens one level up; the policy has to let that stylesheet load.
  expect(page).toContain('<link rel="stylesheet" href="../tokens.css">');
  expect(page).toContain("style-src 'self'");
});
