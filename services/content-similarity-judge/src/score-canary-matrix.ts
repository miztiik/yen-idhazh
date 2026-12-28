/** What can the paired canary answers support, without making missing evidence look good? */
import { isDeepStrictEqual } from "node:util";
import { SameEventVerdictSchema } from "@idhazh/common-contracts/schemas/similarity-judge-evaluation";
import type { MatrixArm, MatrixInput, MatrixPhase, MatrixResult, MatrixSlot } from "./declare-canary-matrix";
import { admitMatrixResult, shardsForPhase } from "./read-canary-matrix";

type Case = MatrixInput["cases"][number];
type Reading = MatrixSlot["reading"];
const unstarted: Reading = { state: "not_started" };
const verdict = (reading: Reading) => reading.state === "accepted" ? reading.verdict : null;
const correct = (pair: { one: Case; ab: Reading; ba: Reading }) =>
  verdict(pair.ab) === pair.one.expected && verdict(pair.ba) === pair.one.expected;
const invalid = (reading: Reading) => reading.state !== "accepted" && reading.state !== "not_started";

export function scoreMatrixArm(input: MatrixInput, evidence: readonly MatrixResult[], model: string,
  phase: MatrixPhase, arm: MatrixArm) {
  const results = evidence.filter(row => row.phase === phase && row.arm === arm && row.model === model);
  const slots = new Map(results.flatMap(result => result.slots.map(slot => [`${slot.case_id}:${slot.order}`, slot.reading] as const)));
  const pairs = input.cases.filter(one => phase !== "baseline" || one.cohort === "canary").map(one => ({
    one, ab: slots.get(`${one.id}:ab`) ?? unstarted, ba: slots.get(`${one.id}:ba`) ?? unstarted,
  }));
  const scope = (cohort: Case["cohort"]) => {
    const subset = pairs.filter(pair => pair.one.cohort === cohort);
    const orders = subset.flatMap(pair => ([["ab", pair.ab], ["ba", pair.ba]] as const).map(([order, reading]) =>
      ({ one: pair.one, reading, key: `${pair.one.id}:${order}` })));
    const seconds = subset.flatMap(pair => pair.ab.state !== "not_started" && pair.ba.state !== "not_started"
      ? [(pair.ab.wall_ms + pair.ba.wall_ms) / 1000] : []).sort((a, b) => a - b);
    const byClass = Object.fromEntries(SameEventVerdictSchema.options.map(expected => [expected, {
      expected: subset.filter(pair => pair.one.expected === expected).length,
      correct: subset.filter(pair => pair.one.expected === expected && correct(pair)).length,
    }]));
    return {
      total: subset.length, correct: subset.filter(correct).length, ordered: orders.length,
      orderedCorrect: orders.filter(({ one, reading }) => verdict(reading) === one.expected).length,
      validOrders: orders.filter(({ reading }) => verdict(reading) !== null).length,
      validPairs: subset.filter(({ ab, ba }) => verdict(ab) !== null && verdict(ba) !== null).length,
      split: subset.filter(({ ab, ba }) => verdict(ab) !== null && verdict(ba) !== null && verdict(ab) !== verdict(ba)).length,
      invalidKeys: new Set(orders.filter(({ reading }) => invalid(reading)).map(({ key }) => key)),
      falseYesKeys: new Set(orders.filter(({ one, reading }) => one.expected !== "YES" && verdict(reading) === "YES")
        .map(({ key }) => key)),
      missing: orders.filter(({ reading }) => reading.state === "not_started").length,
      correctIds: new Set(subset.filter(correct).map(({ one }) => one.id)),
      byClass, p50: seconds[Math.ceil(seconds.length * 0.5) - 1] ?? null,
      p95: seconds[Math.ceil(seconds.length * 0.95) - 1] ?? null,
    };
  };
  const coherent = results.length === shardsForPhase(input, phase) && results.every(row => row.proof === "proved"
    && isDeepStrictEqual(row.runtime, results[0]?.runtime)
    && isDeepStrictEqual(row.model_observation, results[0]?.model_observation)
    && row.prompt_sha256 === results[0]?.prompt_sha256 && row.grammar_sha256 === results[0]?.grammar_sha256
    && row.config_sha256 === results[0]?.config_sha256 && row.max_tokens === results[0]?.max_tokens);
  return {
    model, phase, arm, results, pairs, canaries: scope("canary"), numeric: scope("numeric"),
    complete: coherent && pairs.every(pair => pair.ab.state !== "not_started" && pair.ba.state !== "not_started"),
  };
}
export type MatrixScore = ReturnType<typeof scoreMatrixArm>;

export function compareMatrixPrompts(input: MatrixInput, base: MatrixScore, candidate: MatrixScore) {
  if (!base.complete || !candidate.complete || base.phase === "baseline" || base.phase !== candidate.phase
    || base.model !== candidate.model || base.arm !== "p0" || candidate.arm === "p0"
    || !base.results.every(before => candidate.results.some(after => before.shard === after.shard
      && before.run_id === after.run_id && before.attempt === after.attempt
      && isDeepStrictEqual(before.host, after.host) && isDeepStrictEqual(before.runtime, after.runtime)
      && isDeepStrictEqual(before.model_observation, after.model_observation)
      && isDeepStrictEqual(before.server, after.server) && before.config_sha256 === after.config_sha256
      && before.grammar_sha256 === after.grammar_sha256 && before.max_tokens === after.max_tokens
      && before.prompt_sha256 !== after.prompt_sha256))) return { comparable: false, wins: false, fixed: [], regressions: [],
        medianDelta: null, timedCalls: 0 };
  const fixed = candidate.pairs.filter(pair => correct(pair) && !base.pairs.some(prior => prior.one.id === pair.one.id && correct(prior)));
  const lost = base.pairs.filter(pair => correct(pair) && !candidate.pairs.some(next => next.one.id === pair.one.id && correct(next)));
  const numericTarget = (one: Case) => one.cohort === "numeric" || one.id === input.settings.update_check;
  const targeted = candidate.arm === "p1" ? fixed.some(({ one }) => numericTarget(one))
    : candidate.arm === "p2" ? fixed.some(({ one }) => one.expected === "UNCLEAR")
    : fixed.some(({ one }) => numericTarget(one)) && fixed.some(({ one }) => one.expected === "UNCLEAR");
  const introduced = (later: Set<string>, earlier: Set<string>) => [...later].filter(key => !earlier.has(key));
  const regressions = [
    ...lost.filter(pair => pair.one.expected !== "UNCLEAR").map(({ one }) => `Lost a correct pair: ${one.id}`),
    ...(["canaries", "numeric"] as const).flatMap(cohort => [
      ...introduced(candidate[cohort].falseYesKeys, base[cohort].falseYesKeys).map(key => `New wrong YES: ${key}`),
      ...introduced(candidate[cohort].invalidKeys, base[cohort].invalidKeys).map(key => `New invalid or failed reply: ${key}`),
    ]),
  ];
  if (candidate.canaries.correct < base.canaries.correct) regressions.push("Fewer correct canary pairs");
  if (!candidate.canaries.correctIds.has(input.settings.instruction_check)) regressions.push("Instruction check did not pass");
  const differences = candidate.pairs.flatMap(next => {
    const prior = base.pairs.find(({ one }) => one.id === next.one.id)!;
    return (["ab", "ba"] as const).flatMap(order => prior[order].state !== "not_started" && next[order].state !== "not_started"
      ? [(next[order].wall_ms - prior[order].wall_ms) / 1000] : []);
  }).sort((a, b) => a - b);
  const mid = Math.floor(differences.length / 2);
  const medianDelta = differences.length === 0 ? null
    : differences.length % 2 ? differences[mid]! : (differences[mid - 1]! + differences[mid]!) / 2;
  return { comparable: true, wins: targeted && regressions.length === 0,
    fixed: fixed.map(({ one }) => one.id), regressions, medianDelta, timedCalls: differences.length };
}

export function rankMatrixModels(input: MatrixInput, rows: readonly MatrixResult[]) {
  const scores = input.settings.models.map(model => scoreMatrixArm(input, rows, model.key, "baseline", "p0"));
  const complete = scores.every(score => score.complete
    && isDeepStrictEqual(score.results[0]?.runtime, scores[0]?.results[0]?.runtime)
    && score.results[0]?.run_id === scores[0]?.results[0]?.run_id
    && score.results[0]?.prompt_sha256 === scores[0]?.results[0]?.prompt_sha256
    && score.results[0]?.grammar_sha256 === scores[0]?.results[0]?.grammar_sha256);
  const quality = (a: MatrixScore, b: MatrixScore) =>
    b.canaries.correct - a.canaries.correct || a.canaries.falseYesKeys.size - b.canaries.falseYesKeys.size
    || a.canaries.invalidKeys.size - b.canaries.invalidKeys.size;
  const eligible = scores.filter(score => score.canaries.correctIds.has(input.settings.instruction_check));
  const compare = (a: MatrixScore, b: MatrixScore) => quality(a, b)
    || Number(b.model === input.settings.reference_model) - Number(a.model === input.settings.reference_model);
  const selected = complete ? [...(eligible.length ? eligible : scores)].sort(compare)[0]?.model ?? null : null;
  return { scores, selected, repair: complete && eligible.length === 0 };
}

export function readMatrixEvidence(input: MatrixInput, docs: readonly unknown[]) {
  const rows = docs.map(doc => admitMatrixResult(input, doc));
  if (new Set(rows.map(row => `${row.phase}:${row.model}:${row.arm}:${row.shard}`)).size !== rows.length) {
    throw new Error("Duplicate comparison result; choose one attempt for each condition");
  }
  return rows;
}
