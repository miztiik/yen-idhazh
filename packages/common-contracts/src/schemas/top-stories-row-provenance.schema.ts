/** Which digest provenance and selection-algorithm cells does every Top stories ledger row carry? */
import {
  CommitShaSchema, DateStampSchema, PositiveCountSchema, RunIdSchema,
  SchemaVersionSchema, Sha256Schema, SlugSchema,
} from "./primitives";

export const topStoriesRowProvenance = {
  version: SchemaVersionSchema,
  date: DateStampSchema,
  run_id: RunIdSchema,
  digest_revision: PositiveCountSchema,
  digest_sha256: Sha256Schema,
  assembly_git_sha: CommitShaSchema,
};

export const topStoriesRowSelection = {
  algorithm: SlugSchema,
  algorithm_version: DateStampSchema,
  selection_config_sha256: Sha256Schema,
};

/** From this algorithm version on, lead scores and their terms run from 0 to 1; earlier ones had no ceiling. */
export const UNIT_SCORE_ALGORITHM_VERSION = "2026-12-28";
