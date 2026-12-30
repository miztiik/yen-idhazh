/** Is an answer right against a person's ruling or a known answer, and if not, which kind of error is it? */
import type { Ruling } from "../declare-canary-report";
import type { Outcome, Truth, Verdict } from "./declare-report-page";

/** Only same or different states a truth; skip records that the person moved on. */
export const isDecided = (ruling: Ruling | null | undefined): ruling is Truth =>
  ruling === "same" || ruling === "different";

export function gradeVerdict(verdict: Verdict | null, truth: Truth | null): Outcome {
  if (truth === null) return "unruled";
  if (verdict === null) return "unread";
  if ((verdict === "YES") === (truth === "same")) return "right";
  return verdict === "NO" ? "missed_repeat" : "wrong_merge";
}

export const OUTCOME_WORDS: Record<Outcome, string> = {
  right: "right",
  missed_repeat: "missed repeat",
  wrong_merge: "wrong merge",
  unread: "not read",
  unruled: "not ruled",
};
export const verdictWord = (verdict: Verdict | null) => verdict === null ? "no answer" : verdict === "YES" ? "same" : "different";
