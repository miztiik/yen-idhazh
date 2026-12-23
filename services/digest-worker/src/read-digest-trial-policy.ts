/** Read the bounded trial settings the TypeScript case and replay runners consume. */
import { join } from "node:path";
import { SlugSchema } from "@idhazh/common-contracts";
import { z } from "zod";

// Projection of the Python draw's PipelineTestsConfig; the draw still owns the candidate list.
const TrialPolicy = z.object({
  version: z.literal("2026-09-29"),
  articles_a_dispatch: z.int().min(1).max(8).default(2),
  articles_a_shard: z.int().min(1).max(8).default(1),
  budget_minutes: z.int().min(1).max(350).default(45),
  test_cases: z.array(z.strictObject({
    id: SlugSchema, enabled: z.boolean(), n_parallel: z.int().min(1).max(8).nullable().default(null),
    n_ctx: z.int().min(512).nullable().default(null), asks_for_a_visual_plan: z.boolean().default(true),
  })).min(1).refine(cases => new Set(cases.map(item => item.id)).size === cases.length && cases.some(item => item.enabled)),
});

export async function readDigestTrialPolicy(root: string) {
  return TrialPolicy.parse(await Bun.file(join(root, "config", "pipeline-tests.json")).json());
}

export function digestTrialCaseLayout(root: string, value: unknown) {
  const id = SlugSchema.parse(value);
  const relativeConfigRoot = `backend/var/test-cases/${id}/config`;
  return { id, relativeConfigRoot, configRoot: join(root, ...relativeConfigRoot.split("/")) };
}
