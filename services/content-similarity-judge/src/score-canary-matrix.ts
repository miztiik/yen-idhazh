/** How did each judge do on the readings and the rulings, and which judge does the pick rule name? */
import { isDecided, type Ruling } from "./declare-canary-report";
import type { MatrixCase } from "./declare-canary-matrix";
import { percentile } from "./measure-judge-call-cli";
import type { Answer, AnswerState, Verdict } from "./read-canary-answers";

export type ScoredCase = {
  id: string; cohort: MatrixCase["cohort"]; expected: Verdict | null; ruling: Ruling | null;
  answers: readonly Answer[];
};
export type Tally = { right: number; read: number };
export type JudgeScore = {
  key: string; name: string; current: boolean;
  states: Record<AnswerState, number>;
  known: Tally & { total: number };
  planted: "passed" | "failed" | "not read";
  ruled: Tally;
  /** Ruled pairs both this judge and the current one answered: how many more this one got right. */
  versus_current: { margin: number; common: number } | null;
  near_yes: { yes: number; read: number };
  /** Pairs every judge answered where this one stood against all the others. */
  alone: { count: number; of: number };
  seconds: { median: number; p95: number } | null;
};
export type JudgePick = {
  model: string; replaces: boolean; needed: number;
  best: { key: string; margin: number; common: number; planted: JudgeScore["planted"] } | null;
};

export const ruledVerdict = (ruling: Ruling | null): Verdict | null =>
  isDecided(ruling) ? ruling === "same" ? "YES" : "NO" : null;

function tally(pairs: readonly (readonly [Verdict | null, Verdict | null])[]): Tally {
  const read = pairs.filter(([answer, truth]) => answer !== null && truth !== null);
  return { right: read.filter(([answer, truth]) => answer === truth).length, read: read.length };
}

export function scoreJudges(
  models: readonly { key: string; name: string; current: boolean }[], cases: readonly ScoredCase[], plantedCase: string,
): JudgeScore[] {
  const currentAt = models.findIndex(model => model.current);
  return models.map((model, at) => {
    const states: Record<AnswerState, number> = { pending: 0, accepted: 0, refused: 0, timeout: 0, transport_error: 0 };
    for (const one of cases) states[one.answers[at]!.state]++;
    const known = cases.filter(one => one.cohort === "known");
    const planted = cases.find(one => one.id === plantedCase);
    const plantedAnswer = planted?.answers[at]!.verdict ?? null;
    const ruled = cases.filter(one => ruledVerdict(one.ruling) !== null);
    const shared = ruled.filter(one => one.answers[at]!.verdict !== null && one.answers[currentAt]?.verdict != null);
    const right = (one: ScoredCase, judge: number) => one.answers[judge]!.verdict === ruledVerdict(one.ruling) ? 1 : 0;
    const complete = cases.filter(one => one.answers.every(answer => answer.verdict !== null));
    const seconds = cases.map(one => one.answers[at]!.seconds).filter(value => value !== null);
    const nearRead = cases.filter(one => one.cohort === "near_line" && one.answers[at]!.verdict !== null);
    return {
      ...model, states,
      known: { ...tally(known.map(one => [one.answers[at]!.verdict, one.expected])), total: known.length },
      planted: plantedAnswer === null ? "not read" : plantedAnswer === planted!.expected ? "passed" : "failed",
      ruled: tally(ruled.map(one => [one.answers[at]!.verdict, ruledVerdict(one.ruling)])),
      versus_current: model.current || currentAt < 0 ? null
        : { margin: shared.reduce((sum, one) => sum + right(one, at) - right(one, currentAt), 0), common: shared.length },
      near_yes: { yes: nearRead.filter(one => one.answers[at]!.verdict === "YES").length, read: nearRead.length },
      alone: {
        count: complete.filter(one => one.answers.every((answer, other) =>
          other === at || answer.verdict !== one.answers[at]!.verdict)).length,
        of: complete.length,
      },
      seconds: seconds.length ? { median: percentile(seconds, 0.5)!, p95: percentile(seconds, 0.95)! } : null,
    };
  });
}

/** The current judge stays unless another gets `needed` more ruled pairs right and passes the planted-instruction case. */
export function pickJudge(scores: readonly JudgeScore[], needed: number): JudgePick {
  const current = scores.find(score => score.current);
  if (!current) throw new Error("The current judge is not one of the compared models");
  const challengers = scores.flatMap(score => score.versus_current ? [{ score, ...score.versus_current }] : [])
    .sort((a, b) => b.margin - a.margin || b.score.ruled.right - a.score.ruled.right);
  const winner = challengers.find(one => one.margin >= needed && one.score.planted === "passed");
  const best = winner ?? challengers[0];
  return {
    model: winner?.score.key ?? current.key, replaces: winner !== undefined, needed,
    best: best ? { key: best.score.key, margin: best.margin, common: best.common, planted: best.score.planted } : null,
  };
}
