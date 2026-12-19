/** Produce one real planner HTTP artifact for the native Work boundary replay. */
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { PLANNER_API_PREFIX } from "@idhazh/common-contracts";
import { requestPlannerHttp } from "../scripts/feed-ingest-plan-http-client";
import { source } from "./harvest-recordings";
import { recordedPlan } from "./plan-recordings";
import { createPlanTestServer } from "./plan-test-server";

async function produceSelection(selectionPath: string, revision: string, empty: boolean) {
  const feed = source({
    tier: 3, url: empty ? "https://news.example/empty.xml" : "https://news.example/feed.xml",
  });
  const fixture = await recordedPlan([feed]);
  fixture.runtime.git_sha = revision;
  if (!empty) {
    fixture.transport.recordings.responses[feed.url] = [{ status: 200, body: `
    <rss version="2.0"><channel><title>Recorded research</title>
      <item><title>Science story</title><link>https://news.example/story/?edition=other</link>
        <pubDate>Wed, 21 Oct 2026 09:15:00 GMT</pubDate></item>
    </channel></rss>` }];
    fixture.transport.recordings.bodies.article = fixture.transport.recordings.bodies.article.replace(
      "The research team published its measurements on Wednesday.",
      "The research team published its measurements from a semiconductor foundry on Wednesday.",
    );
  }
  const listener = createPlanTestServer(fixture.inputs, fixture.runtime);
  try {
    const result = await requestPlannerHttp(`${listener.origin}${PLANNER_API_PREFIX}`, fixture.inputs,
      { article_limit: 1, persist_article_text: true }, fixture.directory);
    const member = result.outputs.selected_articles_artifact;
    if (result.http_status !== 200 || !result.summary.planning_complete || !member) {
      throw new Error("The planner HTTP replay did not complete and retain its selection");
    }
    await copyFile(join(fixture.directory, member), selectionPath);
    return result.summary;
  } finally {
    try { await listener.close(); }
    finally { await fixture.close(); }
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    selection: { type: "string" }, revision: { type: "string" }, empty: { type: "boolean" },
  } });
  if (!values.selection || !values.revision) throw new Error("The Work replay requires an output path and revision");
  const summary = await produceSelection(values.selection, values.revision, values.empty === true);
  await Bun.write(Bun.stdout, `${JSON.stringify(summary)}\n`);
  process.exit(0);
}
