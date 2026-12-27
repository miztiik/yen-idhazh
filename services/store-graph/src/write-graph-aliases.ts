/** How does a merged id keep resolving to the node that replaced it? */
import type { Database } from "bun:sqlite";
import type { GraphAlias, RefusedRecord, ResolvedId } from "./declare-graph-contracts";
import { removeGraphNodes } from "./remove-graph-nodes";
import { numberRecords, RecordRefusal, writeEachRecord } from "./write-each-record";
import { dropProposalsNaming } from "./write-graph-proposals";

export function resolveGraphIds(db: Database, ids: readonly string[]): ResolvedId[] {
  return db.query<ResolvedId, [string]>(`
    SELECT wanted.value AS id, COALESCE(alias.new_id, node.id) AS current_id
    FROM json_each(?) AS wanted
    LEFT JOIN alias ON alias.old_id = wanted.value
    LEFT JOIN node ON node.id = wanted.value
    ORDER BY wanted.key`).all(JSON.stringify(ids));
}

/** The old node leaves with its edges; the caller moves its members to the heir first. */
function mergeInto(db: Database, alias: GraphAlias): void {
  const { old_id, new_id, created_at } = alias;
  if (old_id === new_id) throw new RecordRefusal("SELF_ALIAS");
  const target = resolveGraphIds(db, [new_id])[0]!.current_id;
  const held = db.query<{ new_id: string }, [string]>("SELECT new_id FROM alias WHERE old_id = ?").get(old_id);
  if (held !== null) {
    if (held.new_id === target) return;
    throw new RecordRefusal("ID_ALIASED");
  }
  if (target === old_id) throw new RecordRefusal("ALIAS_CYCLE");
  const kindOf = db.query<{ kind: string }, [string]>("SELECT kind FROM node WHERE id = ?");
  // An heir that left the store takes no more merges.
  const heir = target === null ? null : kindOf.get(target);
  if (target === null || heir === null) throw new RecordRefusal("UNKNOWN_ID");
  const replaced = kindOf.get(old_id);
  if (replaced !== null) {
    if (replaced.kind !== heir.kind) throw new RecordRefusal("ALIAS_KIND");
    if (db.query("SELECT 1 FROM edge WHERE target_id = ? AND kind = 'member_of' AND retired_at IS NULL LIMIT 1")
      .get(old_id) !== null) throw new RecordRefusal("HAS_MEMBERS");
  }
  // Ids merged into the old one earlier follow it to the heir, so one lookup always resolves an id.
  db.query("UPDATE alias SET new_id = ? WHERE new_id = ?").run(target, old_id);
  removeGraphNodes(db, [old_id]);
  dropProposalsNaming(db, [old_id]);
  db.query("INSERT INTO alias (old_id, new_id, created_at) VALUES (?, ?, ?)").run(old_id, target, created_at);
}

export function writeGraphAliases(
  db: Database, aliases: readonly GraphAlias[],
): { written: ResolvedId[]; refused: RefusedRecord[] } {
  const result = writeEachRecord(db, numberRecords(aliases), alias => alias.old_id, alias => mergeInto(db, alias));
  return { written: resolveGraphIds(db, result.written.map(record => record.item.old_id)), refused: result.refused };
}
