/** Do two articles' extracted event anchors contradict or lack corroboration below merge ceilings? */
import type { Recipe } from "./declare-cluster-settings";
import { BROAD_BACKDROP_ANCHORS, type EventAnchors } from "./extract-event-anchors";

export type EventAnchorComparison =
  | { status: "compatible"; corroborated: boolean }
  | { status: "veto"; reason: "date_clash" | "quantity_clash" | "uncorroborated_anchors" };

const QUANTITY_RELATIVE_TOLERANCE = 0.025;
const MIN_SPECIFIC_ANCHORS = 2;
const SINGLE_HUB_SIMILARITY_CEILING = 0.88;

const GIVEN_NAME_TO_SURNAME: Readonly<Record<string, string>> = {
  xi: "jinping",
  donald: "trump",
  narendra: "modi",
  mark: "carney",
  andy: "burnham",
  vladimir: "putin",
  volodymyr: "zelenskyy",
  jensen: "huang",
  howard: "lutnick",
  piyush: "goyal",
  sam: "altman",
};

function specificEntitySet(anchors: EventAnchors): Set<string> {
  const raw = new Set<string>();
  for (const token of anchors.namedAnchors) {
    if (!BROAD_BACKDROP_ANCHORS.has(token) && !anchors.broadAnchors.has(token)) {
      raw.add(token);
    }
  }
  // Collapse co-occurring given+surname pairs so one person does not count as two independent anchors.
  for (const [given, surname] of Object.entries(GIVEN_NAME_TO_SURNAME)) {
    if (raw.has(given) && raw.has(surname)) {
      raw.delete(given);
    }
  }
  if (raw.has("super") && raw.has("micro")) {
    raw.delete("super");
    raw.delete("micro");
    raw.add("super_micro");
  }
  return raw;
}

function intersectionCount(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  let count = 0;
  for (const value of smaller) {
    if (larger.has(value)) count++;
  }
  return count;
}

function compareTitlePolities(
  left: EventAnchors,
  right: EventAnchors,
  sharedSpecificCount: number,
): { clash: boolean; sharedBilateral: boolean } {
  const leftPols = left.titlePolities;
  const rightPols = right.titlePolities;

  if (leftPols.size > 0 && rightPols.size > 0) {
    let sharedCount = 0;
    let leftExtra = 0;
    let rightExtra = 0;
    for (const pol of leftPols) {
      if (rightPols.has(pol)) sharedCount++;
      else leftExtra++;
    }
    for (const pol of rightPols) {
      if (!leftPols.has(pol)) rightExtra++;
    }
    // Disjoint bilateral counterparts (e.g. {china, uk} vs {china, france} or {uk, ukraine} vs {ukraine, south_africa}).
    if (leftExtra > 0 && rightExtra > 0) {
      return { clash: true, sharedBilateral: false };
    }
    if (sharedCount >= 2 && leftExtra === 0 && rightExtra === 0) {
      return { clash: false, sharedBilateral: true };
    }
  }

  // Multilateral forum plenary vs bilateral sideline (e.g. "Xi urges G20 members..." vs "Xi urges China, Britain...").
  const leftPlenary = left.titleHasForum && leftPols.size <= 1;
  const rightPlenary = right.titleHasForum && rightPols.size <= 1;
  const leftBilateral = leftPols.size >= 2;
  const rightBilateral = rightPols.size >= 2;
  if (((leftPlenary && rightBilateral) || (rightPlenary && leftBilateral)) && sharedSpecificCount < 2) {
    return { clash: true, sharedBilateral: false };
  }

  return { clash: false, sharedBilateral: false };
}

function datesAgree(leftDate: string, rightDate: string): boolean {
  const leftHasYear = !leftDate.startsWith("--");
  const rightHasYear = !rightDate.startsWith("--");
  if (leftHasYear && rightHasYear) return leftDate === rightDate;
  return leftDate.slice(-5) === rightDate.slice(-5);
}

export function compareExplicitDates(
  leftDates: ReadonlySet<string>,
  rightDates: ReadonlySet<string>,
): "unknown" | "match" | "clash" {
  if (leftDates.size === 0 || rightDates.size === 0) return "unknown";
  for (const left of leftDates) {
    for (const right of rightDates) {
      if (datesAgree(left, right)) return "match";
    }
  }
  return "clash";
}

function valuesMatch(left: number, right: number): boolean {
  const scale = Math.max(Math.abs(left), Math.abs(right));
  return Math.abs(left - right) <= QUANTITY_RELATIVE_TOLERANCE * scale + 1e-9;
}

function compareQuantities(
  leftMap: ReadonlyMap<string, readonly number[]>,
  rightMap: ReadonlyMap<string, readonly number[]>,
): { shared: boolean; clash: boolean } {
  let shared = false;
  let clash = false;
  for (const [unitClass, leftValues] of leftMap) {
    const rightValues = rightMap.get(unitClass);
    if (!rightValues || leftValues.length === 0 || rightValues.length === 0) continue;
    let unitMatched = false;
    for (const one of leftValues) {
      for (const other of rightValues) {
        if (valuesMatch(one, other)) {
          unitMatched = true;
          break;
        }
      }
      if (unitMatched) break;
    }
    if (unitMatched) shared = true;
    else clash = true;
  }
  return { shared, clash };
}

export function compareEventAnchors(
  left: EventAnchors,
  right: EventAnchors,
  conservativeSimilarity: number,
  policy: Pick<Recipe["policy"], "anchor_override_ceiling" | "uncorroborated_merge_ceiling">,
): EventAnchorComparison {
  const dateOutcome = compareExplicitDates(left.explicitDates, right.explicitDates);
  if (dateOutcome === "clash" && conservativeSimilarity < policy.anchor_override_ceiling) {
    return { status: "veto", reason: "date_clash" };
  }

  const quantityOutcome = compareQuantities(left.quantitiesByUnit, right.quantitiesByUnit);
  if (quantityOutcome.clash && conservativeSimilarity < policy.anchor_override_ceiling) {
    return { status: "veto", reason: "quantity_clash" };
  }

  const leftSpecific = specificEntitySet(left);
  const rightSpecific = specificEntitySet(right);
  const sharedSpecificCount = intersectionCount(leftSpecific, rightSpecific);
  const sharedSpecific = sharedSpecificCount > 0;
  const polityOutcome = compareTitlePolities(left, right, sharedSpecificCount);

  if (conservativeSimilarity < policy.uncorroborated_merge_ceiling) {
    if (polityOutcome.clash) {
      return { status: "veto", reason: "uncorroborated_anchors" };
    }
    if (
      leftSpecific.size >= MIN_SPECIFIC_ANCHORS
      && rightSpecific.size >= MIN_SPECIFIC_ANCHORS
      && !sharedSpecific
      && !polityOutcome.sharedBilateral
    ) {
      return { status: "veto", reason: "uncorroborated_anchors" };
    }
    const unsharedLeft = leftSpecific.size - sharedSpecificCount;
    const unsharedRight = rightSpecific.size - sharedSpecificCount;
    if (
      conservativeSimilarity < SINGLE_HUB_SIMILARITY_CEILING
      && sharedSpecificCount === 1
      && unsharedLeft >= 2
      && unsharedRight >= 2
      && !polityOutcome.sharedBilateral
      && dateOutcome !== "match"
      && !quantityOutcome.shared
    ) {
      return { status: "veto", reason: "uncorroborated_anchors" };
    }
  }

  return {
    status: "compatible",
    corroborated: sharedSpecific || polityOutcome.sharedBilateral || dateOutcome === "match" || quantityOutcome.shared,
  };
}
