/** How does a refused Gardener input name itself without quoting the text that broke the rule? */
import { RelPathSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { isCorpusCheckpointFile } from "./name-corpus-checkpoint";

// A refusal says which committed file broke and which rule it broke, in words that are closed, so no word of
// the file reaches a reply or a log. A file that cannot be read as JSON is one of three words. A file a
// contract refuses is `<issue code>@<key path>`: the code the validator gave, and a path of keys the contract
// itself declares, with the position of a list item dropped and the key of a record shown as `*`. The code
// and path of every rule a contract writes are held by the contracts' own tests, so they name each rule, and
// the rule's sentence, which can quote a value, is never used. A rule a reader checks by hand, which no
// contract names, is one word of the closed list below, one word for a rule.
const FILE_FAULT_RULES = ["missing", "unreadable", "not-json"] as const;
// Add a word here, and to the Gardener config page, when a reader checks a new rule by hand; never reuse one
// for a rule it does not name. Two keys that break the same rule share its word.
export const HAND_WRITTEN_RULES = [
  // The file is JSON, and not an object.
  "not-an-object",
  // A count of days, `every_days` or `window.value`, is not a whole number, 1 or more.
  "not-a-whole-day-count",
  // A `window` that is not `{unit: days, value}`.
  "window-not-days",
  // A `window.value` whose cut falls before the first day this program can spell.
  "window-before-first-day",
  // The ledger registry breaks its contract. Its parser is hand-written and names no key, so every fault of it is this one word.
  "ledger-registry-breaks-contract",
  // The ledger registry does not hold the ledger a report is filed into as raw-and-compact: it names no such ledger, or gives it another grain.
  "ledger-not-raw-and-compact",
  // The ledger registry names no ledger a declaration has to be checked against.
  "ledger-not-registered",
  // The Gardener config's `max_shard_minutes` is not below `shard_timeout_ms`, the wait of the shard owner in
  // `config/gardener-service.json`, so the owner would stop a shard that still has time left. The one rule of the
  // config that reads another file, and the file it names is the config.
  "shard-budget-past-owner-timeout",
  // The harvester's `dataset_root` is not one lowercase folder directly under `corpus/`, or is missing.
  "dataset-root-not-a-corpus-folder",
  // The corpus checkpoint, its folder or the `corpus` folder above it is a link.
  "through-a-link",
  // The corpus checkpoint names no `last_run`.
  "last-run-missing",
  // The corpus checkpoint's `last_run` is neither a calendar day spelt YYYY-MM-DD nor null.
  "last-run-not-a-day",
  // The rules below are about a declaration set as a whole, and name the declaration that breaks one.
  // Two declarations own one folder, or one owns a folder inside the other's.
  "folder-owned-twice",
  // A declaration owns a file; a task owns folders.
  "owns-a-file",
  // The declaration that governs a ledger keeps fewer days than the knob that says how far back a reader opens it.
  "window-under-reader-days",
  // The declaration that governs a ledger, or a series, keeps fewer months than the widest console read selects.
  "window-under-console-read",
  // A task that keeps several series does not name exactly its own trees.
  "series-not-the-tasks-trees",
  // A task that does not keep several series declares one.
  "series-on-another-task",
  // A series keeper's `window` is not its full-grain series.
  "window-not-full-grain",
  // A series keeper names a deletion ceiling.
  "ceiling-with-series",
  // A summary series does not keep strictly longer than the rows it summarises.
  "summary-not-longer",
  // A picture cleanup keeps another window than `retention.image_months` states to a reader.
  "picture-window-not-stated",
  // A compaction is not named `compact-<ledger folder>` or `compact-trial-<ledger folder>`.
  "compaction-misnamed",
  // A production compaction's `state_roots` is not `["state"]`.
  "state-roots-not-state",
  // A trial compaction's `state_roots` names something other than a trial root.
  "trial-roots-not-trial",
  // A trial compaction does not own exactly the raw and compact folders of its roots.
  "trial-owns-not-its-folders",
  // A trial compaction keeps fewer days than the trials task's window.
  "trial-reach-under-trials-window",
  // A ledger published to the explorer keeps month files for ever without packing years.
  "explorer-months-unbounded",
  // A ledger published to the explorer reaches back fewer days than the widest console preset.
  "explorer-reach-under-widest-preset",
  // A compaction keeps less than a series that still summarises its ledger's months.
  "reach-under-a-series",
  // A collection task is not named for the collection it prunes.
  "collection-misnamed",
] as const;
const ISSUE_CODE = "[a-z]+(?:_[a-z]+)*";
// A key a contract declares, spelt as an identifier, or `*` for a key of the file's own.
const KEY = "(?:[A-Za-z_][A-Za-z0-9_]*|\\*)";

export type FileFaultRule = (typeof FILE_FAULT_RULES)[number];
export type HandWrittenRule = (typeof HAND_WRITTEN_RULES)[number];
// What `nameContractRule` makes: the validator's issue code, `@`, and the keys.
export type ContractRule = `${string}@${string}`;
export type DeclarationRule = FileFaultRule | HandWrittenRule | ContractRule;

export const DeclarationRuleSchema = z.string().max(256)
  .regex(new RegExp(`^(?:${[...FILE_FAULT_RULES, ...HAND_WRITTEN_RULES].join("|")}|${ISSUE_CODE}@(?:${KEY}(?:\\.${KEY})*)?)$`))
  .describe("The rule the file broke: a word of a closed list, or `<issue code>@<key path>`; never a sentence.");

export const DeclarationFileSchema = RelPathSchema
  .refine(file => (file.startsWith("config/") && file.endsWith(".json")) || isCorpusCheckpointFile(file),
    "a refused file is a .json path under config/, or a corpus checkpoint")
  .describe("The committed file that broke the rule, relative to the repository with POSIX separators.");

export const BrokenDeclarationSchema = z.strictObject({
  file: DeclarationFileSchema,
  rule: DeclarationRuleSchema,
});
export type BrokenDeclaration = z.infer<typeof BrokenDeclarationSchema>;

/** A committed file, a config file or the corpus checkpoint a Gardener step reads, is missing, unreadable or breaks a rule. */
export class GardenerDeclarationRefusal extends Error {
  // `file` comes from a constant, from a task name the config contract has already checked or from a dataset
  // root held to its pattern, and `rule` from the closed grammar above. A pair outside the grammar is a defect
  // in the reader, so it stops here, with a sentence of its own, and never reaches a reply or a log.
  constructor(readonly file: string, readonly rule: DeclarationRule) {
    super(`${file} ${rule}`);
    this.name = "GardenerDeclarationRefusal";
    if (!BrokenDeclarationSchema.safeParse({ file, rule }).success) {
      throw new TypeError("A declaration refusal names a committed file and a closed rule");
    }
  }
}

/** The manual dispatch that started the wake asks for something a wake cannot do. */
export class GardenerDispatchRefusal extends Error {
  constructor(readonly rule: string) {
    super(rule);
    this.name = "GardenerDispatchRefusal";
  }
}
