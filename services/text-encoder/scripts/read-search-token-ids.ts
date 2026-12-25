/** Which token ids does the search encoder's own loader read for each text of a search request? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { SearchTextsRequestSchema } from "../src/declare-search-contracts";
import { loadSearchConfig } from "../src/load-search-config";
import { loadSearchModel } from "../src/load-search-model";

// The route returns a token count and never ids, so a measurement of the ids the process reads has to ask the
// same loader the route calls. Stdin is a request body the route would accept (texts and a cap), without the
// route's batch bound; the answer carries the loader's identity, which the caller compares with the running
// process's own, so ids from another model, graph level or library cannot pass for the process's.
async function main() {
  const request = SearchTextsRequestSchema.safeParse(await Bun.stdin.json().catch(() => undefined));
  if (!request.success) throw new Error("Stdin is not a search request");
  const model = await loadSearchModel(await loadSearchConfig());
  try {
    const ids = request.data.texts.map(text => model.tokenize(text, request.data.max_tokens).ids);
    process.stdout.write(JSON.stringify({ encoder: model.identity, ids }));
  } finally {
    await model.close();
  }
}

// A message of this file's own, or of the loader's: none of them quotes a text.
main().catch(error => {
  writeLogLine(`read-search-token-ids failed: ${error instanceof Error ? error.message : "unknown"}`);
  process.exitCode = 1;
});
