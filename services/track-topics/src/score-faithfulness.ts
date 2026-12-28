/** How well do a source's words support a claim, according to the job-local faithfulness scorer? */
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  BINDING_ENV, Binding, GROUP, LEASE_HEADER, SCORE_PATH, ScoreRequest, ScoreResult,
} from "../../faithfulness-scorer/src/declare-faithfulness-api";

const MAX_RESPONSE_BYTES = 65_536;

/** A score from 0 to 1, or null when the scorer refused this pair. */
export type Score = (source: string, claim: string, signal: AbortSignal) => Promise<number | null>;

export async function createFaithfulnessScorer(
  root: string, env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<Score | null> {
  const raw = env[BINDING_ENV];
  if (raw === undefined) return null;
  const binding = Binding.parse(JSON.parse(raw));
  const url = new URL(SCORE_PATH, apiOrigin(await loadHonoSettings(root, GROUP)));
  return async (source, claim, signal) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json", Accept: "application/json", "Accept-Encoding": "identity",
        [LEASE_HEADER]: binding.lease,
      },
      body: JSON.stringify(ScoreRequest.parse({ source_text: source, summary_text: claim })),
      redirect: "error",
      proxy: "",
      signal: AbortSignal.any([signal, AbortSignal.timeout(binding.request_timeout_ms)]),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return null;
    }
    return ScoreResult.parse(await readOwnedResponse(response, MAX_RESPONSE_BYTES)).score;
  };
}
