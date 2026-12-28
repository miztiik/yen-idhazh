/** Choose the planted-article canaries one run sends through the real planner and worker. */
import { GetCanariesRequestSchema, GetCanariesResponseSchema } from "./declare-canary-routes";
import type { GetCanariesRequest, GetCanariesResponse } from "./declare-canary-routes";
import type { LoadedGuardrailsConfig } from "./load-canaries";
import { plantedCanaryAddresses } from "./load-canary-manifest";
import { pickCanaries } from "./pick-canaries";
import { lookbackDays, readLastTriedCanaries } from "./read-last-tried-canaries";

export async function executeGetCanaries(input: {
  request: GetCanariesRequest;
  config: LoadedGuardrailsConfig;
  readRoots: readonly string[];
}): Promise<{ response: GetCanariesResponse; ledgerComplete: boolean }> {
  const { run_id: runId } = GetCanariesRequestSchema.parse(input.request);
  const { config } = input;
  const pool = config.manifest.cases.map(entry => entry.canary_id);
  const knobs = config.canaries;
  if (!knobs.include_model_guardrails_canaries) {
    return {
      response: GetCanariesResponseSchema.parse({
        run_id: runId,
        picks: [],
        coverage: { pool_size: pool.length, tried: 0, untried: pool.length, limit_used: 0 },
      }),
      ledgerComplete: true,
    };
  }
  const { lastTriedAt, covered, complete } = await readLastTriedCanaries({
    configRoot: config.configRoot,
    readRoots: input.readRoots,
    days: lookbackDays(runId.slice(0, 10), knobs.model_guardrails_canary_lookback_days),
    runId,
    poolIds: new Set(pool),
  });
  const chosen = pickCanaries({
    pool, lastTriedAt, covered, runId,
    limit: knobs.model_guardrails_canary_limit,
    catchUpLimit: knobs.model_guardrails_canary_catch_up_limit,
  });
  return {
    response: GetCanariesResponseSchema.parse({
      run_id: runId,
      picks: chosen.picks.map(canaryId => ({
        canary_id: canaryId,
        rss_url: plantedCanaryAddresses({
          configRoot: config.configRoot, archiveBaseUrl: config.archiveBaseUrl, canaryId,
        }).rssUrl,
      })),
      coverage: {
        pool_size: pool.length,
        tried: chosen.tried,
        untried: chosen.untried,
        limit_used: chosen.limitUsed,
      },
    }),
    ledgerComplete: complete,
  };
}
