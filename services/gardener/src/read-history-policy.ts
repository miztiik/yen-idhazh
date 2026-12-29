/** What does the squash's declaration say a rewrite keeps, whether it runs and how often it may push? */
import { HistoryPolicySchema } from "@idhazh/common-contracts";
import type { HistoryPolicy } from "@idhazh/common-contracts";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { SQUASH_DECLARATION_FILE } from "./get-main-history-squash-due";
import { nameContractRule } from "./name-contract-rule";
import { readCommittedJson } from "./read-committed-json";

/**
 * Read `config/gardener/squash-main-history.json` under `repo`, the checkout being rewritten, and no other declaration, so
 * a broken task elsewhere cannot stop a rewrite. It is read as data and judged by the code root's contract.
 */
export async function readHistoryPolicy(repo: string): Promise<HistoryPolicy> {
  const policy = HistoryPolicySchema.safeParse(await readCommittedJson(repo, SQUASH_DECLARATION_FILE));
  if (!policy.success) {
    throw new GardenerDeclarationRefusal(SQUASH_DECLARATION_FILE, nameContractRule(HistoryPolicySchema, policy.error));
  }
  return policy.data;
}
