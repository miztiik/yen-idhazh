/** Does a later item-health row replace the kept one because it names the machine that ran the item? */
import type { Preference } from "./settled-rows";

type Needed = Readonly<{ machine_job: string | null }>;

/**
 * A work shard files an item's row with `machine_job` when the shard finishes, and assemble files the whole day afterwards
 * with none, because assemble ran on a machine that read none of the items. The row that names its machine is better
 * evidence than one that does not, whichever attempt or file order brought it. Two rows that both name one, or neither,
 * leave the row already on record.
 */
export const preferMachineItemHealth: Preference<Needed> = (later, kept) =>
  ({ winner: Boolean(later.machine_job) && !kept.machine_job ? "later" : "kept" });
