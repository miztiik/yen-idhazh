/** Which who-did-what frames do the verbs of one parsed article state? */
import type { StoryToken } from "./request-story-parse";
import type { StoryFactRules } from "./read-story-facts-settings";

export type ActionFrame = {
  verb: number;
  /** Governing verbs the frame was read through, as "plans" in "plans to buy". */
  chain: number[];
  actors: number[];
  objects: number[];
  negated: boolean;
  planned: boolean;
};

export type ParseTree = ReturnType<typeof readParseTree>;
type Arguments = Pick<ActionFrame, "actors" | "objects">;

// Labels of spaCy's English dependency scheme that the service's relation rules do not name.
const AUXILIARY = ["aux", "auxpass"];
const PASSIVE = ["auxpass", "nsubjpass", "csubjpass"];
const PASSIVE_SUBJECT = ["nsubjpass", "csubjpass"];
// A clause or aside that describes a name is not part of it.
const NOT_PART_OF_A_NAME = new Set([
  "acl", "advcl", "appos", "cc", "ccomp", "conj", "dep", "neg", "parataxis", "punct", "relcl",
]);
const MAX_GOVERNORS = 3;

const unique = (values: number[]) => [...new Set(values)];

export function readParseTree(tokens: readonly StoryToken[], codepoints: readonly string[], rules: StoryFactRules) {
  const children: number[][] = tokens.map(() => []);
  tokens.forEach((token, index) => {
    if (token.head_index !== null && token.head_index !== index) children[token.head_index]!.push(index);
  });
  const starts = new Map(tokens.map((token, index) => [token.start_char, index]));
  const slice = (start: number, end: number) => codepoints.slice(start, end).join("");
  const pos = (i: number) => tokens[i]!.part_of_speech ?? "";
  const dep = (i: number) => tokens[i]!.dependency ?? "";
  const word = (i: number) => slice(tokens[i]!.start_char, tokens[i]!.end_char).toLowerCase();
  const lemma = (i: number) => (tokens[i]!.lemma ?? word(i)).toLowerCase();
  const head = (i: number) => {
    const at = tokens[i]!.head_index;
    return at === null || at === i ? undefined : at;
  };
  const listed = (list: readonly string[], i: number) => list.includes(lemma(i)) || list.includes(word(i));
  const childrenBy = (i: number, deps: readonly string[]) => children[i]!.filter(child => deps.includes(dep(child)));
  const isVerb = (i: number) => rules.relation.action_pos.includes(pos(i)) && !AUXILIARY.includes(dep(i));
  /** The token a span's words hang from: the one whose head lies outside the span. */
  const spanHead = (span: { start_char: number; end_char: number }): number | undefined => {
    for (let i = starts.get(span.start_char) ?? tokens.length; i < tokens.length; i++) {
      if (tokens[i]!.end_char > span.end_char) return undefined;
      const at = head(i);
      if (at === undefined || tokens[at]!.start_char < span.start_char || tokens[at]!.end_char > span.end_char) return i;
    }
    return undefined;
  };
  /** A head with its own modifiers, as the source spells them. */
  const phrase = (i: number): string => {
    let start = tokens[i]!.start_char;
    let end = tokens[i]!.end_char;
    const seen = new Set([i]);
    const pending = [...children[i]!];
    while (pending.length > 0) {
      const next = pending.pop()!;
      if (seen.has(next) || NOT_PART_OF_A_NAME.has(dep(next))
        || (dep(next) === "det" && listed(rules.negating_words, next))) continue;
      seen.add(next);
      start = Math.min(start, tokens[next]!.start_char);
      end = Math.max(end, tokens[next]!.end_char);
      pending.push(...children[next]!);
    }
    return slice(start, end).replace(/\s+/gu, " ").trim();
  };
  /** "meets" or "is meeting", but not "has met": the verb is not past, and it or a helper is present. */
  const present = (i: number) => !/\bTense=Past\b/u.test(tokens[i]!.morphology ?? "")
    && [i, ...childrenBy(i, AUXILIARY)].some(j => /\bTense=Pres\b/u.test(tokens[j]!.morphology ?? ""));
  return { tokens, slice, pos, dep, word, lemma, head, listed, childrenBy, isVerb, spanHead, phrase, present };
}

export function readActionFrames(tree: ParseTree, rules: StoryFactRules): ActionFrame[] {
  const { relation } = rules;
  const conjoined = (i: number): number[] =>
    [i, ...tree.childrenBy(i, [relation.conjunction_dependency]).flatMap(conjoined)];
  const passive = (i: number) => tree.childrenBy(i, PASSIVE).length > 0;
  const inOrder = (values: number[]) => values.sort((left, right) => left - right);
  const own = (i: number): Arguments => ({
    actors: inOrder([
      ...tree.childrenBy(i, relation.actor_dependencies),
      ...tree.childrenBy(i, [relation.agent_dependency])
        .flatMap(agent => tree.childrenBy(agent, [relation.agent_object_dependency])),
    ].flatMap(conjoined)),
    objects: inOrder(tree.childrenBy(i, relation.object_dependencies).flatMap(conjoined)),
  });

  /** A verb without its own subject takes the grammatical subject of the verb it hangs from. */
  const inherit = (verb: number, donor: number, donated: Arguments): Arguments => {
    const passiveSubjects = tree.childrenBy(donor, PASSIVE_SUBJECT).flatMap(conjoined);
    const subject = !passive(donor) ? donated.actors : passiveSubjects.length > 0 ? passiveSubjects : donated.objects;
    const mine = own(verb);
    return passive(verb)
      ? { actors: mine.actors, objects: [...subject, ...mine.objects] }
      : { actors: mine.actors.length > 0 ? mine.actors : subject, objects: mine.objects };
  };

  const framed = (verb: number, depth = 0): Arguments | undefined => {
    const mine = own(verb);
    // A passive without an agent has no actor, but still says what happened to whom.
    if (tree.childrenBy(verb, PASSIVE_SUBJECT).length > 0) return mine;
    const donor = tree.head(verb);
    if (tree.dep(verb) === relation.conjunction_dependency && donor !== undefined && tree.isVerb(donor)
      && mine.actors.length === 0 && depth < MAX_GOVERNORS) {
      const donated = framed(donor, depth + 1);
      if (donated !== undefined) return inherit(verb, donor, donated);
    }
    return mine.actors.length > 0 ? mine : undefined;
  };

  const negatedVerb = (i: number) => tree.childrenBy(i, ["neg"]).length > 0;
  const negatedArgument = (i: number) => tree.listed(rules.negating_words, i)
    || tree.childrenBy(i, ["det", "neg"]).some(child => tree.listed(rules.negating_words, child));
  const modal = (i: number, negated: boolean) => {
    const helpers = tree.childrenBy(i, ["aux"]).map(tree.lemma);
    const future = helpers.includes("have") ? rules.perfect_future_modals : rules.future_modals;
    return helpers.some(helper => future.includes(helper) && !(negated && helper === "could"));
  };
  const planWord = (i: number) => tree.listed(rules.plan_verbs, i) || tree.listed(rules.plan_words, i);
  const complement = (i: number) => tree.childrenBy(i, ["xcomp"]).find(tree.isVerb);
  /** The word that makes a verb a plan or a refusal: itself, or an adjective after "be", as in "is likely to". */
  const carrierOf = (verb: number): number | undefined => {
    if (planWord(verb) || tree.listed(rules.negating_verbs, verb)) return verb;
    if (tree.lemma(verb) !== "be") return undefined;
    return tree.childrenBy(verb, ["acomp", "attr", "advmod"]).find(planWord);
  };

  /** Read through "plans to" and "failed to" down to the verb that says what would happen. */
  const resolve = (
    verb: number, args: Arguments, chain: number[], planned: boolean, negated: boolean,
  ): ActionFrame => {
    const carrier = chain.length < MAX_GOVERNORS ? carrierOf(verb) : undefined;
    const next = carrier === undefined ? undefined : complement(carrier) ?? complement(verb);
    if (carrier !== undefined && next !== undefined) {
      const refuses = tree.listed(rules.negating_verbs, carrier);
      return resolve(next, inherit(next, verb, args), [...chain, verb],
        planned || !refuses, negated || refuses || negatedVerb(verb));
    }
    const governor = tree.head(verb);
    const clause = governor !== undefined && ["ccomp", "xcomp"].includes(tree.dep(verb)) ? governor : undefined;
    const refused = negated || negatedVerb(verb) || [...args.actors, ...args.objects].some(negatedArgument)
      || (clause !== undefined && tree.listed(rules.negating_verbs, clause));
    const coordinated = tree.dep(verb) === relation.conjunction_dependency && governor !== undefined
      && modal(governor, refused);
    const intended = planned || modal(verb, refused) || coordinated
      || (carrier !== undefined && tree.listed(rules.plan_verbs, carrier))
      || (clause !== undefined && tree.listed(rules.plan_verbs, clause));
    return { verb, chain, actors: unique(args.actors), objects: unique(args.objects), negated: refused, planned: intended };
  };

  const frames = new Map<number, ActionFrame>();
  tree.tokens.forEach((_, verb) => {
    if (!tree.isVerb(verb)) return;
    const args = framed(verb);
    if (args === undefined) return;
    const frame = resolve(verb, args, [], false, false);
    const held = frames.get(frame.verb);
    // A complement read through its governor says more than the same verb read alone.
    if (held === undefined || held.chain.length < frame.chain.length) frames.set(frame.verb, frame);
  });
  return [...frames.values()];
}
