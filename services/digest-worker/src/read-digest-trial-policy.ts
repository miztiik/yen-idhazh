/** Read the committed trial settings the plan, case and replay runners consume. */
import { join } from "node:path";
import { SlugSchema, UrlSchema } from "@idhazh/common-contracts";
import { z } from "zod";

/** A list of fewer addresses would make the draw decorative, so no config edit can shrink below it. */
const MINIMUM_CANDIDATES = 20;
const distinct = (values: readonly string[]) => new Set(values).size === values.length;

const Candidate = z.strictObject({
  url: UrlSchema.describe("An article this pipeline has fetched, extracted and summarized before."),
  source_id: SlugSchema.describe("The active feed in config/sources.json that carried it."),
  title: z.string().min(1).max(500).regex(/\S/u).describe("The page's own headline, which no feed can supply any more."),
});

const TestCase = z.strictObject({
  id: SlugSchema.describe("What the test case is called in the log and in the artifact."),
  enabled: z.boolean().describe("Whether a dispatch runs this test case."),
  n_parallel: z.int().min(1).max(8).nullable().default(null)
    .describe("How many shards share one model server; null is one, which is what production serves."),
  n_ctx: z.int().min(512).nullable().default(null)
    .describe("The model window for this case; null keeps the committed value."),
  asks_for_a_visual_plan: z.boolean().default(true)
    .describe("False leaves visuals.enabled_kinds empty, so no picture can be asked for."),
});

export const DigestTrialPolicySchema = z.strictObject({
  version: z.literal("2026-09-29"),
  articles_a_dispatch: z.int().min(1).max(8).default(2).describe("How many addresses one dispatch draws."),
  articles_a_shard: z.int().min(1).max(8).default(1).describe("How many of those articles one shard works through."),
  budget_minutes: z.int().min(1).max(350).default(45).describe("What one runner of a test case is allowed."),
  candidates: z.array(Candidate).min(MINIMUM_CANDIDATES)
    .refine(list => distinct(list.map(item => item.url)), "a candidate address appears twice")
    .refine(list => distinct(list.map(item => item.source_id)), "two candidates name one feed")
    .describe("The addresses a dispatch draws from, one per feed."),
  test_cases: z.array(TestCase).min(1)
    .refine(cases => distinct(cases.map(item => item.id)), "two test cases share a name")
    .refine(cases => cases.some(item => item.enabled), "no test case is enabled")
    .describe("The passes a dispatch may run; only enabled ones start."),
}).refine(policy => policy.articles_a_dispatch <= policy.candidates.length, "the draw asks for more addresses than the list holds")
  .meta({
    version: "2026-09-29",
    readCompatibility: "Only the committed config is read.",
    changelog: [{ version: "2026-09-29", change: "A test case carries enabled, and the articles split into shards." }],
  });

export type DigestTrialPolicy = z.infer<typeof DigestTrialPolicySchema>;

export async function readDigestTrialPolicy(root: string) {
  return DigestTrialPolicySchema.parse(await Bun.file(join(root, "config", "pipeline-tests.json")).json());
}

export function digestTrialCaseLayout(root: string, value: unknown) {
  const id = SlugSchema.parse(value);
  const relativeConfigRoot = `backend/var/test-cases/${id}/config`;
  return { id, relativeConfigRoot, configRoot: join(root, ...relativeConfigRoot.split("/")) };
}
