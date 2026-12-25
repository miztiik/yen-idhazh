/** Which text may name one member of a collection, so that it can never be read as a path or an address? */
import { MemberIdSchema } from "@idhazh/common-contracts";
import { TaskInputError } from "./declare-task-errors";

// A member's id is what a pass records to resume from and what it lists as taken, and it comes from a listing: a
// GitHub answer, a file name. The contract's pattern admits `a/../b`, `a/./b` and `a//b`, and none of those may
// ever become a path or part of an address, so a segment that is empty, `.` or `..` is refused here as well.

/** The id, or a refusal that names the rule and never quotes the text. */
export function readMemberId(text: string): string {
  if (!MemberIdSchema.safeParse(text).success) {
    throw new TaskInputError("a member's id is letters, digits, dots, hyphens and slashes, starting with a letter or a digit");
  }
  if (text.split("/").some(segment => segment === "" || segment === "." || segment === "..")) {
    throw new TaskInputError("a member's id has no empty, `.` or `..` segment, so it can never climb out of a folder");
  }
  return text;
}
