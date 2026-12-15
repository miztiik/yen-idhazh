/** Prove Row #5 Stage-2 event verification across shadow, enforce, witness pairs, and degradation. */
import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { ArticleWindow, Recipe } from "../src/declare-cluster-contracts";
import type { Article, Placement } from "../src/declare-cluster-contracts";
import { VERIFY_STORY_PAIRS_VERSION, VerifierIdentitySchema } from "../src/declare-encoder-client-contracts";
import type { VerifyPairInput, VerifyStoryPairsResult } from "../src/declare-encoder-client-contracts";
import type { RepresentedWindow } from "../src/represent-articles";
import { verifyAmbiguousJoins, type StoryPairVerifier } from "../src/verify-ambiguous-joins";

const DAY = "2026-12-10";
const PUBLISHED = `${DAY}T06:00:00Z`;
const baseRecipe = Recipe.parse(JSON.parse(readFileSync(
  new URL("../../../config/cluster-stories/presets/initial.json", import.meta.url), "utf8",
)));

const VERIFIER_IDENTITY = VerifierIdentitySchema.parse({
  model_id: "Xenova/nli-deberta-v3-xsmall",
  revision: "a".repeat(40),
  runtime: "transformers-js-onnx-fp32",
  head_kind: "nli_3way",
  max_tokens: 512,
  preset_sha256: "b".repeat(64),
});

function unitVec(coords: readonly number[]): number[] {
  const norm = Math.hypot(...coords);
  return coords.map(v => v / norm);
}

function placement(id: string, fields: Partial<Article>): Placement {
  return {
    day: DAY,
    article: {
      item_id: id,
      vertical: "tech",
      source_url: `https://wire.example/${id}`,
      source_id: `source-${id}`,
      source_name: `Outlet ${id}`,
      title: "Headline",
      summary: "Complete summary.",
      published_at: PUBLISHED,
      time_source: "feed",
      band: "high",
      truncated: false,
      rank_score: 1,
      introduced_by_run: 1,
      carried_by: 1,
      ...fields,
    },
  };
}

function buildSequentialLawsuitWindow() {
  // E1 ("Company X announces quarterly earnings") and L1 ("Company X sued by regulator the next day")
  // share actor Company X with raw cosine 0.88 in [floor_min=0.85, auto_accept=0.92), so baseline merges {E1, L1}.
  // L2 is a paraphrased report of the lawsuit with raw cosine 0.79 to L1 (in grey-zone [0.78, 0.85))
  // and raw cosine 0.70 to E1 (below min_all_pairs_cosine=0.78 when E1+L1 are merged).
  const vEarnings = unitVec([1, 0, 0, 0]);
  const vLawsuit1 = unitVec([0.88, 0.47497368, 0, 0]);
  // cos(vLawsuit1, vLawsuit2) = 0.88*0.70 + 0.47497368*0.36634137 = 0.616 + 0.1740025 = 0.7900
  // cos(vEarnings, vLawsuit2) = 0.70
  const vLawsuit2 = unitVec([0.70, 0.36634137, 0.61293882, 0]);

  const articles = [
    placement("tech-01", {
      source_name: "Market Desk",
      title: "Company X announces quarterly earnings growth",
      summary: "Company X announced strong quarterly earnings growth driven by enterprise chip sales.",
      rank_score: 3,
    }),
    placement("tech-02", {
      source_name: "Legal Wire",
      title: "Company X sued by regulator the next day",
      summary: "Federal securities regulator sued Company X over distributor accounting disclosures.",
      rank_score: 2,
    }),
    placement("tech-03", {
      source_name: "Civic Chronicle",
      title: "Watchdog files civil enforcement action against Company X",
      summary: "The securities watchdog filed a civil lawsuit against Company X alleging rebate omissions.",
      rank_score: 1,
    }),
  ];

  const request = ArticleWindow.parse({
    date: DAY,
    cutoff: `${DAY}T12:00:00Z`,
    articles,
  });

  const fullVectors = new Map<string, readonly number[]>([
    ["tech-01", vEarnings],
    ["tech-02", vLawsuit1],
    ["tech-03", vLawsuit2],
  ]);
  const titleVectors = new Map<string, readonly number[]>([
    ["tech-01", unitVec([1, 0, 0])],
    ["tech-02", unitVec([0.85, 0.52678269, 0])],
    ["tech-03", unitVec([0.70, 0.52678269, 0.48166378])],
  ]);

  const represented: RepresentedWindow = {
    articles,
    fullVectors,
    titleVectors,
    skips: [],
  };

  const verifier: StoryPairVerifier = async (pairs: readonly VerifyPairInput[]) => {
    const results = pairs.map(pair => {
      const combined = `${pair.left_title} ${pair.left_summary} || ${pair.right_title} ${pair.right_summary}`.toLowerCase();
      const hasEarnings = combined.includes("earnings");
      const hasLawsuit = combined.includes("sued") || combined.includes("lawsuit") || combined.includes("enforcement");
      if (hasEarnings && hasLawsuit) {
        return {
          status: "completed" as const,
          event_relation: "different_event" as const,
          reason_code: "different_action" as const,
          confidence: 0.92,
          left_quotes: [pair.left_title],
          right_quotes: [pair.right_title],
          tokens_in: 36,
        };
      }
      return {
        status: "completed" as const,
        event_relation: "same_event" as const,
        reason_code: "same_occurrence" as const,
        confidence: 0.89,
        left_quotes: [pair.left_title],
        right_quotes: [pair.right_title],
        tokens_in: 36,
      };
    });
    return {
      version: VERIFY_STORY_PAIRS_VERSION,
      status: "ready",
      verifier: VERIFIER_IDENTITY,
      results,
      work: {
        tokens_in: results.length * 36,
        successful_texts: results.length,
        forwards: results.length * 2,
        model_seconds: 0.01,
        elapsed_ms: 2,
        skips: 0,
      },
    } satisfies VerifyStoryPairsResult;
  };

  return { request, represented, verifier };
}

test("shadow mode logs StoryEventDecision without changing baseline clusters; enforce mode splits sequential events and rescues 0.79 paraphrases", async () => {
  const { request, represented, verifier } = buildSequentialLawsuitWindow();
  // Committed preset enables enforce mode once a Stage-2 verifier preset is pinned.
  expect(baseRecipe.verification.mode).toBe("enforce");

  const offOutcome = await verifyAmbiguousJoins({
    request,
    represented,
    recipe: { ...baseRecipe, verification: { ...baseRecipe.verification, mode: "off" } },
    deadline: Infinity,
    verifier,
  });
  expect(offOutcome.clusters.map(c => c.member_item_ids)).toEqual([["tech-01", "tech-02"], ["tech-03"]]);
  expect(offOutcome.decisions).toEqual([]);
  expect(offOutcome.diagnostics.merges_rejected_different_event).toBe(0);

  const shadowOutcome = await verifyAmbiguousJoins({
    request,
    represented,
    recipe: { ...baseRecipe, verification: { ...baseRecipe.verification, mode: "shadow" } },
    deadline: Infinity,
    verifier,
  });
  // Shadow mode keeps exact baseline clusters while recording structured StoryEventDecision evidence.
  expect(shadowOutcome.clusters.map(c => c.member_item_ids)).toEqual([["tech-01", "tech-02"], ["tech-03"]]);
  expect(shadowOutcome.diagnostics.merges_rejected_different_event).toBe(1);
  expect(shadowOutcome.decisions).toContainEqual(expect.objectContaining({
    left_member_ids: ["tech-01"],
    right_member_ids: ["tech-02"],
    baseline_decision: "merge",
    final_decision: "merge",
    verification_status: "completed",
    event_relation: "different_event",
    reason_code: "different_action",
  }));

  const enforceOutcome = await verifyAmbiguousJoins({
    request,
    represented,
    recipe: { ...baseRecipe, verification: { ...baseRecipe.verification, mode: "enforce" } },
    deadline: Infinity,
    verifier,
  });
  // Enforce mode splits E1 ("tech-01") from L1 ("tech-02") in Wave 1 and merges L1 + L2 ("tech-02", "tech-03") at 0.79 cosine in Wave 2.
  expect(enforceOutcome.clusters.map(c => c.member_item_ids)).toEqual([["tech-01"], ["tech-02", "tech-03"]]);
  expect(enforceOutcome.diagnostics.merges_rejected_different_event).toBe(1);
  expect(enforceOutcome.diagnostics.merges_verified_same_event).toBe(1);
  expect(enforceOutcome.decisions).toContainEqual(expect.objectContaining({
    left_member_ids: ["tech-01"],
    right_member_ids: ["tech-02"],
    baseline_decision: "merge",
    final_decision: "keep_separate",
    event_relation: "different_event",
    reason_code: "different_action",
  }));
  expect(enforceOutcome.decisions).toContainEqual(expect.objectContaining({
    left_member_ids: ["tech-02"],
    right_member_ids: ["tech-03"],
    decision_stratum: "grey_zone_candidate",
    baseline_decision: "keep_separate",
    final_decision: "merge",
    event_relation: "same_event",
    reason_code: "same_occurrence",
  }));
});

test("checks weakest cross-member witness in addition to cluster anchors (Decision M2) and degrades safely on unavailable or budget_exhausted", async () => {
  // Multi-member join: {A, B} already auto-accepted at 0.96; C agrees with anchor A (same_event)
  // but clashes with weakest cross-member B (different_event).
  const vA = unitVec([1, 0, 0]);
  const vB = unitVec([0.96, 0.28, 0]);
  const vC = unitVec([0.90, -0.10, 0.42426407]); // cos(A,C)=0.90, cos(B,C)=0.836 (weakest witness is B-C)

  const articles = [
    placement("tech-10", {
      source_name: "Desk A",
      title: "Harbor crane terminal reopens",
      summary: "Harbor crane terminal reopened alongside regional rail freight overview.",
      rank_score: 5,
    }),
    placement("tech-11", {
      source_name: "Desk B",
      title: "Container berth resumes operations",
      summary: "Container berth resumed operations at the main port on Thursday.",
      rank_score: 4,
    }),
    placement("tech-12", {
      source_name: "Desk C",
      title: "Inland freight depot opens",
      summary: "An inland rail freight depot opened in the northern industrial park.",
      rank_score: 1,
    }),
  ];

  const request = ArticleWindow.parse({ date: DAY, cutoff: `${DAY}T12:00:00Z`, articles });
  const represented: RepresentedWindow = {
    articles,
    fullVectors: new Map([["tech-10", vA], ["tech-11", vB], ["tech-12", vC]]),
    titleVectors: new Map([["tech-10", [1, 0]], ["tech-11", [1, 0]], ["tech-12", [1, 0]]]),
    skips: [],
  };

  const seenWitnesses: string[] = [];
  const bridgeVerifier: StoryPairVerifier = async pairs => {
    const results = pairs.map(pair => {
      seenWitnesses.push(`${pair.left_title} <-> ${pair.right_title}`);
      const isWeakestClash =
        (pair.left_title.includes("Container berth") && pair.right_title.includes("Inland freight"))
        || (pair.right_title.includes("Container berth") && pair.left_title.includes("Inland freight"));
      return isWeakestClash
        ? {
          status: "completed" as const,
          event_relation: "different_event" as const,
          reason_code: "different_place" as const,
          confidence: 0.88,
          left_quotes: [pair.left_title],
          right_quotes: [pair.right_title],
          tokens_in: 24,
        }
        : {
          status: "completed" as const,
          event_relation: "same_event" as const,
          reason_code: "same_occurrence" as const,
          confidence: 0.85,
          left_quotes: [pair.left_title],
          right_quotes: [pair.right_title],
          tokens_in: 24,
        };
    });
    return {
      version: VERIFY_STORY_PAIRS_VERSION,
      status: "ready",
      verifier: VERIFIER_IDENTITY,
      results,
      work: { tokens_in: 48, successful_texts: results.length, forwards: results.length * 2, model_seconds: 0.01, elapsed_ms: 1, skips: 0 },
    };
  };

  const enforced = await verifyAmbiguousJoins({
    request,
    represented,
    recipe: { ...baseRecipe, verification: { ...baseRecipe.verification, mode: "enforce" } },
    deadline: Infinity,
    verifier: bridgeVerifier,
  });
  expect(seenWitnesses.length).toBe(2);
  // Auto-accepted {tech-10, tech-11} stays intact while bridge C ("tech-12") is rejected via weakest witness!
  expect(enforced.clusters.map(c => c.member_item_ids)).toEqual([["tech-10", "tech-11"], ["tech-12"]]);

  // Unavailable verifier preserves baseline clusters and defers independent grey-zone rescues without throwing.
  const greyArticles = [
    ...articles,
    placement("tech-13", {
      source_name: "Desk D",
      title: "Solar battery tender opens in Perth",
      summary: "Western grid operators opened a 200 MW solar battery tender in Perth.",
      rank_score: 2,
    }),
    placement("tech-14", {
      source_name: "Desk E",
      title: "Perth utility launches battery storage auction",
      summary: "Perth utility officials launched the 200 MW battery storage auction.",
      rank_score: 1,
    }),
  ];
  const greyRequest = ArticleWindow.parse({ date: DAY, cutoff: `${DAY}T12:00:00Z`, articles: greyArticles });
  const greyRepresented: RepresentedWindow = {
    articles: greyArticles,
    fullVectors: new Map([
      ["tech-10", vA],
      ["tech-11", vB],
      ["tech-12", vC],
      ["tech-13", unitVec([0, 0, 1])],
      ["tech-14", unitVec([0, 0.6, 0.8])], // cos = 0.80 in grey-zone [0.78, 0.85)
    ]),
    titleVectors: new Map([
      ["tech-10", [1, 0, 0]],
      ["tech-11", [1, 0, 0]],
      ["tech-12", [1, 0, 0]],
      ["tech-13", [0, 0, 1]],
      ["tech-14", [0, 0, 1]],
    ]),
    skips: [],
  };
  const unavailableOutcome = await verifyAmbiguousJoins({
    request: greyRequest,
    represented: greyRepresented,
    recipe: { ...baseRecipe, verification: { ...baseRecipe.verification, mode: "enforce" } },
    deadline: Infinity,
    verifier: null,
  });
  expect(unavailableOutcome.clusters.map(c => c.member_item_ids)).toEqual([
    ["tech-10", "tech-11", "tech-12"],
    ["tech-13"],
    ["tech-14"],
  ]);
  expect(unavailableOutcome.diagnostics.merges_deferred_stage2).toBe(0);
  expect(unavailableOutcome.decisions).toEqual([]);

  // First-batch HTTP status:"unavailable" probes at most once, short-circuits remaining batches, and records 0 deferrals.
  let unavailableCalls = 0;
  const httpUnavailableOutcome = await verifyAmbiguousJoins({
    request: greyRequest,
    represented: greyRepresented,
    recipe: { ...baseRecipe, verification: { ...baseRecipe.verification, mode: "enforce" } },
    deadline: Infinity,
    batchSize: 1,
    verifier: async pairs => {
      unavailableCalls++;
      return {
        version: VERIFY_STORY_PAIRS_VERSION,
        status: "unavailable",
        verifier: null,
        results: pairs.map(() => ({ status: "unavailable" as const, tokens_in: 0 })),
        work: { tokens_in: 0, successful_texts: 0, forwards: 0, model_seconds: 0, elapsed_ms: 1, skips: pairs.length },
      };
    },
  });
  expect(unavailableCalls).toBe(1);
  expect(httpUnavailableOutcome.diagnostics.merges_deferred_stage2).toBe(0);
  expect(httpUnavailableOutcome.decisions).toEqual([]);

  // Genuine active-verifier budget exhaustion still increments merges_deferred_stage2 and emits defer decisions.
  const budgetOutcome = await verifyAmbiguousJoins({
    request: greyRequest,
    represented: greyRepresented,
    recipe: { ...baseRecipe, verification: { ...baseRecipe.verification, mode: "enforce" } },
    deadline: Infinity,
    verifier: async pairs => ({
      version: VERIFY_STORY_PAIRS_VERSION,
      status: "budget_exhausted",
      verifier: null,
      results: pairs.map(() => ({ status: "budget_exhausted" as const, tokens_in: 0 })),
      work: { tokens_in: 0, successful_texts: 0, forwards: 0, model_seconds: 0, elapsed_ms: 1, skips: pairs.length },
    }),
  });
  expect(budgetOutcome.diagnostics.merges_deferred_stage2).toBe(2);
  expect(budgetOutcome.decisions.find(d => d.decision_stratum === "grey_zone_candidate")).toMatchObject({
    verification_status: "budget_exhausted",
    final_decision: "defer",
  });
});
