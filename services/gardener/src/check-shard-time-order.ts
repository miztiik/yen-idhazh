/** Does a shard's time budget end before the owner stops waiting for the shard? */
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { nameContractRule } from "./name-contract-rule";
import { readCommittedJson } from "./read-committed-json";
import { GARDENER_CONFIG_FILE } from "./read-gardener-declarations";
import { GARDENER_SERVICE_SETTINGS_FILE, GardenerServiceSettingsSchema } from "./read-gardener-service-settings";

// Minutes to milliseconds: a unit, not a knob.
const MILLISECONDS_PER_MINUTE = 60_000;

/**
 * Refuse a config whose `max_shard_minutes` is at or past `shard_timeout_ms`, the wait of the shard owner. The tasks'
 * budget counts from the moment they start, and the owner's wait from the moment it sent the command, so a budget that
 * is not below the wait lets the owner stop a shard that still had time, when its tasks were told to go on and its
 * landing had not begun. The wait itself sits under the job's own limit, which no code can read, so that half of the
 * order is the committed numbers' to keep. The refusal names the Gardener config, the file that holds the number a
 * person changes first, and is made before the first task runs.
 */
export async function checkShardTimeOrder(root: string, maxShardMinutes: number): Promise<void> {
  const settings = GardenerServiceSettingsSchema.safeParse(await readCommittedJson(root, GARDENER_SERVICE_SETTINGS_FILE));
  if (!settings.success) throw new GardenerDeclarationRefusal(GARDENER_SERVICE_SETTINGS_FILE, nameContractRule(GardenerServiceSettingsSchema, settings.error));
  if (maxShardMinutes * MILLISECONDS_PER_MINUTE >= settings.data.shard_timeout_ms) {
    throw new GardenerDeclarationRefusal(`config/${GARDENER_CONFIG_FILE}`, "shard-budget-past-owner-timeout");
  }
}
