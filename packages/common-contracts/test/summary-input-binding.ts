/** Run the summary-input projections used by the site build. */
import { z } from "zod";
import {
  ExtractCapProjectionSchema,
  parseSourceFeedNames,
  SourceFeedNamesProjectionSchema,
} from "../src/schemas/summary-input-settings.schema";
import { wordsAtTokenCap } from "../src/words-at-token-cap";

const request = z.object({
  appConfigs: z.array(z.unknown()),
  capTokens: z.array(z.number().int()),
  sourceCases: z.array(z.unknown()),
  sourceConfig: z.unknown(),
}).parse(await Bun.stdin.json());

const sourceResults = request.sourceCases.map((payload) => {
  const parsed = SourceFeedNamesProjectionSchema.safeParse(payload);
  return parsed.success
    ? { accepted: true, feedNames: parseSourceFeedNames(payload) }
    : { accepted: false, feedNames: null };
});
const appResults = request.appConfigs.map((payload) => {
  const parsed = ExtractCapProjectionSchema.safeParse(payload);
  return parsed.success
    ? { accepted: true, capTokens: parsed.data.extract.truncation_cap_tokens }
    : { accepted: false, capTokens: null };
});

process.stdout.write(`${JSON.stringify({
  capWords: request.capTokens.map(wordsAtTokenCap),
  feedNames: parseSourceFeedNames(request.sourceConfig),
  sourceResults,
  appResults,
})}\n`);
