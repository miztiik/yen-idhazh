/** Do the storage projections retain the Python-owned physical layouts? */
import { expect, test } from "bun:test";
import { FILE_ENVELOPE_VERSION } from "@idhazh/common-contracts";
import { appendIdentityColumns, describeObjectSchema } from "@idhazh/ledger-file-writer";
import { PythonOwnedLedgerProjections } from "../../../tools/check-publication/src/python-owned-ledger-projections";
import {
  SELECTED_TOP_STORY_ROW_VERSION, SELECTION_RUN_ROW_VERSION,
  SelectedTopStoryRowSchema, SelectionRunRowSchema,
} from "../src/top-stories-ledger-rows";

test("binds the current stored columns and stamps to the Python-owned projections", () => {
  for (const [name, version, schema] of [
    ["selected-top-stories", SELECTED_TOP_STORY_ROW_VERSION, SelectedTopStoryRowSchema],
    ["selection-runs", SELECTION_RUN_ROW_VERSION, SelectionRunRowSchema],
  ] as const) {
    const expected = PythonOwnedLedgerProjections[name]!;
    expect(expected.schemaVersion).toBe(version);
    const actual = appendIdentityColumns(describeObjectSchema(schema).fields, FILE_ENVELOPE_VERSION);
    expect(actual.map(field => ({
      name: field.name, nullable: field.nullable, kind: field.type.kind, scalar: field.type.scalar,
    }))).toEqual(expected.fields.map(field => ({
      name: field.name, nullable: field.nullable, kind: field.type.kind, scalar: field.type.scalar,
    })));
  }
});
