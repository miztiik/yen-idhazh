/** Is a story's text already counted among earlier stories, so it adds no vote? */
import type { StoryFingerprint } from "@idhazh/common-contracts";
import { createHash } from "node:crypto";

export type StoryMark = {
  text_sha: string;
  fingerprint: StoryFingerprint | null;
  /** False when extraction cut the article, so its fingerprint never removes a story. */
  fingerprint_complete: boolean;
};

export const markText = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

function isSameArticle(one: StoryMark, other: StoryMark, floor: number): boolean {
  const [left, right] = [one.fingerprint, other.fingerprint];
  if (!one.fingerprint_complete || !other.fingerprint_complete || left === null || right === null) return false;
  if (left.recipe !== right.recipe || left.signature.length !== right.signature.length) return false;
  const equal = left.signature.reduce((count, value, index) => count + Number(value === right.signature[index]), 0);
  return equal >= floor * left.signature.length;
}

export function isStoryCopy(story: StoryMark, earlier: readonly StoryMark[], floor: number): boolean {
  return earlier.some(other => other.text_sha === story.text_sha || isSameArticle(story, other, floor));
}
