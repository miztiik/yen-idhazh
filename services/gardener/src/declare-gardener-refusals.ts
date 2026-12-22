/** How does a refused Gardener planning input name itself without quoting the text that broke the rule? */
import { RelPathSchema } from "@idhazh/common-contracts";
import { z } from "zod";

// A refusal says which committed file broke and which rule it broke, in words that are closed, so no word of
// the file reaches a reply or a log. A file fails before its contract reads it by one of three words. A
// contract fails it as `<issue code>@<key path>`: the code the validator gave, and a path of keys the contract
// itself declares, with the position of a list item dropped and the key of a record shown as `*`. The code
// and path of every rule a contract writes are held by the contracts' own tests, so they name each rule, and
// the rule's sentence, which can quote a value, is never used.
const FILE_FAULT_RULES = ["missing", "unreadable", "not-json"] as const;
const ISSUE_CODE = "[a-z]+(?:_[a-z]+)*";
// A key a contract declares, spelt as an identifier, or `*` for a key of the file's own.
const KEY = "(?:[A-Za-z_][A-Za-z0-9_]*|\\*)";

export const DeclarationRuleSchema = z.string().max(256)
  .regex(new RegExp(`^(?:${FILE_FAULT_RULES.join("|")}|${ISSUE_CODE}@(?:${KEY}(?:\\.${KEY})*)?)$`))
  .describe("The rule the file broke: missing, unreadable, not-json, or `<issue code>@<key path>`; never a sentence.");

export const DeclarationFileSchema = RelPathSchema
  .refine(file => file.startsWith("config/") && file.endsWith(".json"), "a committed config file is a .json path under config/")
  .describe("The committed file that broke the rule, relative to the repository with POSIX separators.");

export const BrokenDeclarationSchema = z.strictObject({
  file: DeclarationFileSchema,
  rule: DeclarationRuleSchema,
});
export type BrokenDeclaration = z.infer<typeof BrokenDeclarationSchema>;

/** The config, or one declaration it names, is missing, unreadable or breaks its contract. */
export class GardenerDeclarationRefusal extends Error {
  // `file` comes from a constant or from a task name the config contract has already checked, and `rule` from
  // the closed grammar above. A pair outside the grammar is a defect in the reader, so it stops here, with a
  // sentence of its own, and never reaches a reply or a log.
  constructor(readonly file: string, readonly rule: string) {
    super(`${file} ${rule}`);
    this.name = "GardenerDeclarationRefusal";
    if (!BrokenDeclarationSchema.safeParse({ file, rule }).success) {
      throw new TypeError("A declaration refusal names a committed config file and a closed rule");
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
