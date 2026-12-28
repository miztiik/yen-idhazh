/** Which of an article's action frames is the story's main action? */
import type { ActionFrame, ParseTree } from "./read-action-frames";
import type { StoryFactRules } from "./read-story-facts-settings";

function compareRanks(left: readonly number[], right: readonly number[]): number {
  const at = left.findIndex((value, index) => value !== right[index]);
  return at === -1 ? 0 : right[at]! - left[at]!;
}

/**
 * The headline verb picks the action. A verb that only reports or describes never matches the headline; then an
 * event beats a report, the lead beats the rest, shared names break a tie, and the earliest wins.
 */
export function chooseMainAction(input: {
  frames: readonly ActionFrame[];
  tree: ParseTree;
  headline: ReadonlySet<string>;
  rules: StoryFactRules;
}): ActionFrame | undefined {
  const { frames, tree, headline, rules } = input;
  const named = (i: number) => headline.has(tree.lemma(i)) || headline.has(tree.word(i));
  const introducesClause = (i: number) => tree.childrenBy(i, ["ccomp"]).length > 0;
  // "Acme added 200 jobs" is an event; "Acme added that" and "Acme has 200 plants" are not.
  const reports = (frame: ActionFrame) => tree.listed(rules.stative_verbs, frame.verb)
    || (tree.listed(rules.speech_verbs, frame.verb) && (frame.objects.length === 0 || introducesClause(frame.verb)));
  const eventive = (frame: ActionFrame) =>
    !reports(frame) && !(frame.objects.length === 0 && introducesClause(frame.verb));
  const ranked = frames.map(frame => ({ frame, rank: [
    Number((!reports(frame) && named(frame.verb)) || frame.chain.some(named)),
    Number(eventive(frame)),
    Number(tree.tokens[frame.verb]!.sentence_index < rules.lead_sentences),
    new Set([...frame.actors, ...frame.objects].filter(named)).size,
    -tree.tokens[frame.verb]!.sentence_index,
    -frame.verb,
  ] })).sort((left, right) => compareRanks(left.rank, right.rank));
  const best = ranked[0]?.frame;
  if (best === undefined || best.objects.length > 0) return best;
  const clause = frames.find(frame => {
    const opening = frame.chain[0] ?? frame.verb;
    return tree.head(opening) === best.verb && tree.dep(opening) === "ccomp" && eventive(frame);
  });
  // The announcing verb stays out of the chain, so its date is read as the report's, not the action's.
  return clause === undefined ? best
    : { ...clause, negated: clause.negated || best.negated, planned: clause.planned || best.planned };
}
