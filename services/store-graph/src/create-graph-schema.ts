/** Which tables, indexes and triggers make the database refuse a graph that breaks the tree? */
import type { Database } from "bun:sqlite";
import {
  CHANGE_OPS, EDGE_KINDS, NODE_KINDS, NODE_STATES, PROPOSAL_KINDS, WEIGHT_KINDS, type NodeKind,
} from "./declare-graph-contracts";

export const GRAPH_SCHEMA_VERSION = "2026-12-27" as const;

const oneOf = (column: string, values: readonly string[]) =>
  `${column} IN (${values.map(value => `'${value}'`).join(", ")})`;

const SCHEMA = `
CREATE TABLE store_info (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE parent_rule (
  child_kind TEXT NOT NULL, parent_kind TEXT NOT NULL, PRIMARY KEY (child_kind, parent_kind)
) STRICT, WITHOUT ROWID;

CREATE TABLE node (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (${oneOf("kind", NODE_KINDS)}),
  name TEXT,
  props TEXT NOT NULL CHECK (json_valid(props)),
  state TEXT CHECK (${oneOf("state", NODE_STATES)}),
  created_at TEXT NOT NULL,
  last_report_at TEXT,
  retired_at TEXT,
  cold_month TEXT,
  CHECK (cold_month IS NULL OR retired_at IS NOT NULL)
) STRICT;
CREATE INDEX node_by_kind ON node (kind, id);
CREATE INDEX node_live_by_kind ON node (kind, id) WHERE retired_at IS NULL;
CREATE INDEX node_by_cold_month ON node (cold_month) WHERE cold_month IS NOT NULL;

CREATE TABLE edge (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (${oneOf("kind", EDGE_KINDS)}),
  source_id TEXT NOT NULL REFERENCES node (id),
  target_id TEXT NOT NULL REFERENCES node (id),
  weight REAL,
  weight_kind TEXT CHECK (${oneOf("weight_kind", WEIGHT_KINDS)}),
  weight_version TEXT,
  evidence TEXT NOT NULL CHECK (json_valid(evidence)),
  created_at TEXT NOT NULL,
  retired_at TEXT,
  CONSTRAINT self_edge CHECK (source_id <> target_id)
) STRICT;
CREATE UNIQUE INDEX edge_one_parent ON edge (source_id) WHERE kind = 'member_of' AND retired_at IS NULL;
CREATE INDEX edge_by_source ON edge (source_id, kind);
CREATE INDEX edge_by_target ON edge (target_id, kind);

-- A merged id is never free again, so its alias outlives the heir: no foreign key on new_id.
CREATE TABLE alias (
  old_id TEXT PRIMARY KEY NOT NULL,
  new_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (old_id <> new_id)
) STRICT;
CREATE INDEX alias_by_new ON alias (new_id);

CREATE TABLE change (
  change_id TEXT PRIMARY KEY NOT NULL,
  op TEXT NOT NULL CHECK (${oneOf("op", CHANGE_OPS)}),
  level TEXT NOT NULL CHECK (${oneOf("level", NODE_KINDS)}),
  subject_id TEXT NOT NULL,
  from_ids TEXT NOT NULL CHECK (json_valid(from_ids)),
  to_ids TEXT NOT NULL CHECK (json_valid(to_ids)),
  weight REAL,
  evidence TEXT NOT NULL CHECK (json_valid(evidence)),
  reason TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  decided_at TEXT NOT NULL
) STRICT;
CREATE INDEX change_by_time ON change (decided_at, change_id);
CREATE TABLE change_month (month TEXT PRIMARY KEY NOT NULL) STRICT, WITHOUT ROWID;

CREATE TABLE proposal (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (${oneOf("kind", PROPOSAL_KINDS)}),
  node_ids TEXT NOT NULL CHECK (json_valid(node_ids)),
  first_seen_at TEXT NOT NULL,
  agreeing_runs INTEGER NOT NULL CHECK (agreeing_runs >= 1),
  last_run_id TEXT NOT NULL,
  -- A run checked its nodes and has not sent it; a checkpoint drops it if no later call does.
  unseen INTEGER NOT NULL DEFAULT 0 CHECK (unseen IN (0, 1))
) STRICT;

CREATE TRIGGER node_keeps_its_kind BEFORE UPDATE OF kind ON node WHEN OLD.kind <> NEW.kind
BEGIN SELECT RAISE(ABORT, 'KIND_CHANGED'); END;

CREATE TRIGGER node_id_is_not_an_alias BEFORE INSERT ON node
WHEN EXISTS (SELECT 1 FROM alias WHERE old_id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'ID_ALIASED'); END;

-- A stub holds only stubs: a node retires after its members, and a member comes back after its parent.
CREATE TRIGGER node_retires_after_its_members BEFORE UPDATE OF retired_at ON node
WHEN NEW.retired_at IS NOT NULL AND EXISTS (
  SELECT 1 FROM edge JOIN node AS child ON child.id = edge.source_id
  WHERE edge.target_id = NEW.id AND edge.kind = 'member_of' AND edge.retired_at IS NULL AND child.retired_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'HAS_LIVE_MEMBERS'); END;

CREATE TRIGGER node_comes_back_after_its_parent BEFORE UPDATE OF retired_at ON node
WHEN NEW.retired_at IS NULL AND EXISTS (
  SELECT 1 FROM edge JOIN node AS parent ON parent.id = edge.target_id
  WHERE edge.source_id = NEW.id AND edge.kind = 'member_of' AND edge.retired_at IS NULL AND parent.retired_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'RETIRED_PARENT'); END;

CREATE TRIGGER edge_keeps_live_members_out_of_stubs BEFORE INSERT ON edge
WHEN NEW.kind = 'member_of' AND NEW.retired_at IS NULL
  AND EXISTS (SELECT 1 FROM node WHERE id = NEW.source_id AND retired_at IS NULL)
  AND EXISTS (SELECT 1 FROM node WHERE id = NEW.target_id AND retired_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'RETIRED_PARENT'); END;

-- A missing end is left to the foreign key, and a retired edge may outlive a parent rule that was turned off.
CREATE TRIGGER edge_parent_is_one_level_up BEFORE INSERT ON edge
WHEN NEW.kind = 'member_of' AND NEW.retired_at IS NULL
  AND EXISTS (SELECT 1 FROM node WHERE id = NEW.source_id) AND EXISTS (SELECT 1 FROM node WHERE id = NEW.target_id)
  AND NOT EXISTS (
    SELECT 1 FROM node AS child, node AS parent, parent_rule AS rule
    WHERE child.id = NEW.source_id AND parent.id = NEW.target_id
      AND rule.child_kind = child.kind AND rule.parent_kind = parent.kind)
BEGIN SELECT RAISE(ABORT, 'PARENT_KIND'); END;

-- follows and related say how one story cluster relates to another.
CREATE TRIGGER edge_links_story_clusters BEFORE INSERT ON edge
WHEN NEW.kind <> 'member_of'
  AND EXISTS (SELECT 1 FROM node WHERE id IN (NEW.source_id, NEW.target_id) AND kind <> 'story_cluster')
BEGIN SELECT RAISE(ABORT, 'LINK_KIND'); END;
`;

export function createGraphSchema(db: Database): void {
  db.transaction(() => {
    db.run(SCHEMA);
    db.query("INSERT INTO store_info (key, value) VALUES ('schema_version', ?)").run(GRAPH_SCHEMA_VERSION);
  })();
}

export function readGraphSchemaVersion(db: Database): string | null {
  return db.query<{ value: string }, []>("SELECT value FROM store_info WHERE key = 'schema_version'").get()?.value ?? null;
}

/** The parent rules of this run's settings, which the edge trigger reads. */
export function writeParentRules(db: Database, allowed: Readonly<Record<NodeKind, readonly NodeKind[]>>): void {
  db.transaction(() => {
    db.run("DELETE FROM parent_rule");
    const insert = db.query("INSERT INTO parent_rule (child_kind, parent_kind) VALUES (?, ?)");
    for (const child of NODE_KINDS) for (const parent of allowed[child]) insert.run(child, parent);
  })();
}
