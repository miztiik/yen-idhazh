/** What did each enabled trial case do with the drawn articles, and did one come back summarized? */
import { dirname, join } from "node:path";
import { DigestItemIdSchema } from "@idhazh/common-contracts";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { z } from "zod";
import { ARTICLE_MEMBER_SUFFIX, HEALTH_MEMBER_SUFFIX, SUMMARY_MEMBER_SUFFIX } from "../src/digest-item-members";
import { parseDigestMember, readOptionalDigestMember } from "../src/read-digest-sealed-item";
import { digestTrialCaseLayout, readDigestTrialPolicy, type DigestTrialPolicy } from "../src/read-digest-trial-policy";

/** Each drawn article is read by name; one a failed runner never filed is named as missing. */
export async function reportDigestTrial(root: string, policy: DigestTrialPolicy, expected: readonly string[]) {
  const lines = ["| test case | articles | summarized | slowest article (s) | failed |", "| --- | --- | --- | --- | --- |"];
  const silent: string[] = [];
  const missing: string[] = [];
  const unsummarized: string[] = [];
  for (const testCase of policy.test_cases.filter(item => item.enabled)) {
    const items = join(dirname(digestTrialCaseLayout(root, testCase.id).configRoot), "run", "items");
    const absent: string[] = [];
    const failed: string[] = [];
    let summarized = 0;
    let slowestMs = 0;
    for (const id of expected) {
      const read = (suffix: string) => readOptionalDigestMember(join(items, `${id}${suffix}`));
      if (await read(ARTICLE_MEMBER_SUFFIX) === undefined) absent.push(id);
      const summary = await read(SUMMARY_MEMBER_SUFFIX);
      if (summary !== undefined && parseDigestMember(SummarySchema, summary, SUMMARY_MEMBER_SUFFIX).status === "ok") {
        summarized += 1;
      }
      const health = await read(HEALTH_MEMBER_SUFFIX);
      if (health !== undefined) {
        const row = parseDigestMember(ItemHealthRowSchema, health, HEALTH_MEMBER_SUFFIX);
        slowestMs = Math.max(slowestMs, row.item_total_ms ?? 0);
        if (row.outcome !== "ok") failed.push(`${id}:${row.code}`);
      }
    }
    const landed = expected.length - absent.length;
    let note = failed.join(", ") || "-";
    if (landed === 0) {
      silent.push(testCase.id);
      note = "nothing recorded";
    } else {
      if (summarized === 0) unsummarized.push(testCase.id);
      if (absent.length > 0) missing.push(`${testCase.id} is missing ${absent.join(" ")}`);
    }
    lines.push(`| ${testCase.id} | ${landed} | ${summarized} | ${Math.floor(slowestMs / 1000)} | ${note} |`);
  }
  lines.push("", `the draw asked every test case for ${expected.join(" and ")}`);
  const off = policy.test_cases.filter(item => !item.enabled).map(item => item.id);
  if (off.length > 0) lines.push(`switched off in config/pipeline-tests.json: ${off.join(", ")}`);
  if (silent.length > 0) lines.push(`these test cases produced nothing: ${silent.join(", ")}`);
  if (missing.length > 0) lines.push(`a runner of these test cases filed nothing: ${missing.join("; ")}`);
  return { markdown: lines.join("\n"), unsummarized };
}

if (import.meta.main) {
  const root = process.cwd();
  const expected = z.string().transform(value => value.split(/\s+/u).filter(Boolean).sort())
    .pipe(z.array(DigestItemIdSchema).min(1)).parse(process.env.EXPECTED_ITEM_IDS);
  const { markdown, unsummarized } = await reportDigestTrial(root, await readDigestTrialPolicy(root), expected);
  // The workflow appends stdout to the run page, so only the report goes there.
  process.stdout.write(`${markdown}\n`);
  // Articles that all stopped before the model answered say nothing about the model, so the job fails.
  if (unsummarized.length > 0) {
    writeLogLine(`no article came back summarized, so these test cases said nothing about the model: ${unsummarized.join(", ")}`);
    process.exitCode = 1;
  }
}
