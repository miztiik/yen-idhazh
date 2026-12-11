/** Do two articles' extracted event anchors contradict or lack corroboration below merge ceilings? */
import type { Recipe } from "./declare-cluster-settings";
import type { EventAnchors } from "./extract-event-anchors";

export type EventAnchorComparison =
  | { status: "compatible"; corroborated: boolean }
  | { status: "veto"; reason: "date_clash" | "quantity_clash" | "uncorroborated_anchors" };

const QUANTITY_RELATIVE_TOLERANCE = 0.025;
const MIN_SPECIFIC_ANCHORS = 2;

function hasSharedMember(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  for (const value of smaller) {
    if (larger.has(value)) return true;
  }
  return false;
}

function datesAgree(leftDate: string, rightDate: string): boolean {
  const leftHasYear = !leftDate.startsWith("--");
  const rightHasYear = !rightDate.startsWith("--");
  if (leftHasYear && rightHasYear) return leftDate === rightDate;
  return leftDate.slice(-5) === rightDate.slice(-5);
}

function compareExplicitDates(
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
  const sharedNamed = hasSharedMember(left.namedAnchors, right.namedAnchors);
  const dateOutcome = compareExplicitDates(left.explicitDates, right.explicitDates);
  if (dateOutcome === "clash" && conservativeSimilarity < policy.anchor_override_ceiling) {
    return { status: "veto", reason: "date_clash" };
  }

  const quantityOutcome = compareQuantities(left.quantitiesByUnit, right.quantitiesByUnit);
  if (quantityOutcome.clash && conservativeSimilarity < policy.anchor_override_ceiling) {
    return { status: "veto", reason: "quantity_clash" };
  }

  if (
    conservativeSimilarity < policy.uncorroborated_merge_ceiling
    && left.namedAnchors.size >= MIN_SPECIFIC_ANCHORS
    && right.namedAnchors.size >= MIN_SPECIFIC_ANCHORS
    && !sharedNamed
  ) {
    return { status: "veto", reason: "uncorroborated_anchors" };
  }

  return {
    status: "compatible",
    corroborated: sharedNamed || dateOutcome === "match" || quantityOutcome.shared,
  };
}
