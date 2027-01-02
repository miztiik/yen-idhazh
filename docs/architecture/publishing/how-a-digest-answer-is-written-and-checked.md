# How a digest answer is written and checked

**Last Updated**: 2027-01-02

Once [story choice](how-a-reader-asks-the-digest.md) has found candidate
stories, how does a model in the reader's browser answer from them, and how is
the answer scored? The
[chat page](how-a-reader-asks-the-digest.md#the-chat-page) calls it, and the
[evaluation](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md)
scores it.

The code is in [`packages/curious-chat`](../../../packages/curious-chat).
`run-chat-turn.ts` runs one turn; each stage is its own module.

## Five stages

| Stage | What happens | Who does it |
| --- | --- | --- |
| Query | Rules decide the kind of question; the chat model also reads what the reader wants and plans searches, or calls it small talk | Rules, then the chat model |
| Retrieve | Up to `retrieve.candidates` stories are ranked by meaning and headline words, plus older ones for [background](how-a-reader-asks-the-digest.md#which-days-it-reads) | The search encoder and code |
| Rerank | Each candidate is scored against the question and the planned searches; those that answer and add something are kept | The reranker |
| Write | The model reads the kept stories and answers in its own words, shown as it writes | The chat model |
| Check | Once the answer is shown, each claim is checked against the stories, listed with the steps above it and scored | The verifier |

A count stops after retrieval: code writes its sentence and no model runs. A
question no story answers stops after reranking, with a configured reply. Plain
small talk stops after the query, with a configured reply. An
overview keeps the days' leads without reranking. `runChatTurn` takes the
request (question, the previous turn, today's UTC day and the device's
`budgets` entry) and the services (the model, the helper models and the digest
reader), streams the answer as the reader sees it, and returns the model's words,
the shown answer, the stories it cites and a trace of each stage. An
`AbortSignal` stops the writing, and the words written until then stay.

The reranker and the verifier are two small
[helper models](how-a-readers-browser-loads-a-chat-model.md#the-helper-models)
beside the chat model.

## Query

[Rules decide the kind](how-a-reader-asks-the-digest.md#each-kind-of-question-reads-differently).
A message made only of `small_talk` phrases ("hi, who are you") gets its group's
`reply`, with no model and no story. For a question or a follow-up, the chat
model then reads what the reader wants and plans the search, on every device, in
at most `intent.output_tokens` tokens, from a few examples. It does not reason
first (`intent.think`), and its reply is started with `intent.prefill`: asked
alone, a small reasoning model answered the question instead of planning. It
replies with labelled lines:

- `Intent:` what the reader wants to understand;
- `Type:` fact, why, impact, next, compare, who, status, what or chat;
- `Question:` the question as one sentence that stands on its own;
- `Search:` up to `max_searches` short searches: the answer, the cause, and
  reactions or what comes next.

A follow-up's call also reads the previous question and the title of the first
story its answer cited, fenced as untrusted text, so "who does that affect" can
name what "that" is. A question typed all in capitals is read lower-cased. The
type words in `intent.type_words` ("why", "affect", "will") decide the type
first, then the model's `Type:` ("yes/no" reads as `fact`), else `what`.

The labelled lines are the only ones read, and nothing after the searches is.
`Type: chat` marks a greeting, thanks or a question about the assistant. A small
model can say so of a news question, so it holds only when no story
[answers the question](#rerank). Then the model replies in a sentence or two
under `prompts.chat_system`, with no story and no check.

The restated question is used only when it is one line, or a question followed
by more, within `max_words` and `max_chars`, keeps every number and acronym of
the question and `keep_topic_share` of its topic words, adds at most
`max_new_words` new words, none a number or a name, does not end in a full stop
or colon, and does not speak to the reader ("you", "I"): a statement or a new
name is the model answering from memory. A search is used only when it is within
`max_search_words` and `max_chars`, carries no address and names at least one of
the question's topic words. A follow-up's question and searches must instead
name the earlier subject, two of its topic words or all of fewer, or they wander
to whatever shares a common name. The question's own words are always searched,
so a rejected line loses nothing. The export keeps the whole reply, its
reasoning, and why a question was rejected.

## Rerank

The reranker scores each candidate's title and summary against the question (the
restated one when kept, else the reader's, which for a follow-up is the previous
question and the new one) and against each planned search. It reads at most
`helpers.reranker.max_tokens` of each pair, and a search with the same words as
the question is not scored again.
Up to the device's `stories` are kept from those reaching `rerank.keep_logit`
against the question and scoring within `rerank.keep_margin` of the best, and,
once any reaches the floor, from those a search scores at
`rerank.search_keep_logit` or more and the question scores it at least
`rerank.search_veto_logit`. Each story ranks at its best score, a search's less
`rerank.search_discount`. They are taken one at a time by maximal marginal
relevance: each is the one that answers best while adding what the chosen ones
do not say (`rerank.mmr_lambda`, the share given to relevance; the rest
penalises words shared with a chosen story). So a second report of an event is
read when it adds a reason or a reaction, and left out when it only repeats.
Stories only a search admits take at most `rerank.search_share` of the places,
rounded up. While a story from the window answers the question, stories from
before it take at most `rerank.older_share`; when none does, they are all the
answer has, so they are not capped.
A follow-up keeps the last answer's cited stories in at most half the places,
however they score. When no story reaches the floor, the chat says it does not
know (`weak_reply`), lists the best `rerank.weak_stories` and asks no model: told
that no story answers, small models answered anyway. With no candidate story in
the window no model runs either. When the helper models cannot load, the
retrieval order stands, one telling of each event. On the case set every
answerable question had a story above the floor, and 8 of the 11 unanswerable
ones had none.

## Write

The prompt is a system turn, today's date filled in, and then one user turn: the
stories, each with its title, source, day and summary (whole sentences up to the
device's `story_chars`), fenced as untrusted text; the question, after the
previous one for a follow-up; and the instruction. Every model reads the same
prompt. `prompts.answer_system` makes it a thinking partner rather than a
lecturer: work out what the stories say together, name who claims what and who
denies it, give a cause only when a story reports one, say when the facts fall
short, and test a view the reader offers. The instruction is the question type's
(`prompts.type_instructions`, or `prompts.overview_instruction`), then
`prompts.closing`, which sets the shape. Only a fact question asks for bold:
asked on a why question, the model bolds whole sentences, which are not shown.
The stories carry no numbers, and the model is asked neither to cite nor to say
it does not know: [code cites each sentence](#what-the-reader-sees), and says it
does not know when no story reaches the floor.

A model rarely looks for a denial itself. When a sentence of a story read holds a
`prompts.dispute_words` phrase and a topic word of the question, the instruction
also carries `prompts.dispute_note`.

A question that asks more than one thing, such as "why did it strike, and who
gains?", opens a part with each `prompts.part_words` word at its start or after
punctuation, "and" or "or". Two parts add `prompts.parts_note` to the
instruction.

Story text passes through the shared
[source-text cleaner](../contracts/schemas.md) and is joined to one line a field,
and its bracketed numbers become round brackets, so a story can write neither a
new story, a new question nor a citation. The model gets no tools. Each prompt is
fresh: a follow-up carries its subject through the restated question, or else
the previous question, not through history. The prompt is counted with the
model's own tokenizer, and the last-ranked stories are left out until the answer
fits within the device's `context_tokens`.

With `think` on, a model that can
[reason](how-a-readers-browser-loads-a-chat-model.md#answering-and-stopping)
works through the stories before it answers. Its reasoning tokens are added to
the answer limit. The reader sees the reasoning as a step before the answer.

A model that writes no answer is asked once more, without reasoning, with the
answer started for it (`prompts.reply_start`): a small model sometimes ends its
turn without writing a word.

### What the reader sees

[`show-answer.ts`](../../../packages/curious-chat/src/show-answer.ts) turns the
model's words into the shown answer, while they arrive and once more at the end.
It removes addresses, so a story cannot plant a link (a bare domain keeps its
name: "Amazon.com" reads as "Amazon"), citations of stories the model did not
read, copied story credits, an opening line about answering ("Okay, here's my
response:"), a first line that only repeats the question, labels copied from the
instructions ("Main point:", "Facts:"), words about the given text ("Based on the
provided text, ..."), a sentence naming the prompt's own markers, a closing offer
of more help, and rules and link targets. A small model can call the stories
"the UNTRUSTED source", after the markers around them; that reads as "the
coverage", and its sentences stay. A citation
written before a sentence moves after it, where the check and the page read it.
The page draws no citations: it reads them to choose the sources it lists.
A citation or word still being written is held back until whole.

A markdown heading, or a short line of nothing but bold with words after it, is
shown as a section heading; a heading with nothing under it is dropped. The
check, the citations and the copy pass over headings, which state nothing.

Bold and italics stay, as pairs: the page draws them as elements, never as HTML
from the model, and drops any stray mark. More bold would stress nothing, so at
most `emphasis.bold_spans` phrases of `emphasis.bold_words` words stay bold, and
a whole line never does. A list item's short label ("Cash: ...") is bold too.
Nothing else is withheld or changed, and the page never renders the words as
markdown or HTML.

The model is not asked to number anything, so once the answer is whole,
[`cite-sentences.ts`](../../../packages/curious-chat/src/cite-sentences.ts)
checks each sentence's words against each read story's title and the part of its
summary the model read, rarer words counting more. When a story holds
`cite.min_share` of them, the sentence
cites it, unless the model wrote a number whose story is within `cite.margin` of
the best. Refusals, lead-ins and sentences citing two or more stories, which set
accounts side by side, are left alone, and the words never change.

| Outcome | When | What the reader sees |
| --- | --- | --- |
| `answered` | The model wrote | The answer and its sources |
| `declined` | No candidate story reaches `rerank.keep_logit` | `weak_reply` and the closest stories |
| `nothing_found` | No candidate story | Which days were searched |
| `count` | A count | The count sentence code wrote |
| `stopped` | The reader stopped it while it planned, searched or ranked | "Stopped", with no answer |

## Check

After the answer is shown, its claims are checked. The page lists each claim as
supported, not found or contradicted, and the verdicts feed the
[measures](#measures-of-each-turn), the console and the export. They never change
the answer's words.

The answer is split into sentences with
[compromise](https://github.com/spencermountain/compromise), which keeps
abbreviations such as "Mr." and "U.S." inside their sentence, and a citation
written after the full stop counts for the sentence before it. A leading "Yes,"
or "No,", openers such as "The evidence states that" or "Based on the news
reports,", and words a removed citation leaves hanging ("as stated in.") are
dropped, so what is checked is the fact. A refusal ("I don't know if ..."), talk
about answering ("Okay, here is my response"), or a line ending in a colon claims
nothing.

The verifier is a natural language inference model: for a passage and a claim,
it says how likely the passage entails the claim and how likely it contradicts
it. A story is read as short passages, its title and each sentence with the one
before it, under its source and day. Each claim is read against the
`verify.passages` passages sharing most of its words, rarer words counting more,
and each cited story's closest. A story entails a claim when a passage of it
does. It disputes a claim when none does, a passage holding `contradict_share` of
the claim's words contradicts it (`contradict_min`) more strongly than it entails
it, and the story reports every figure the claim states; a story silent on a
date cannot contradict it. A figure written as money ("$96.65", "400 crore
rupees") must be money in the story too, so an exchange rate cannot support a sum
sold.

| Verdict | When |
| --- | --- |
| `supported` | Stories entail it (`entail_min`) and hold its figures, and none disputes it or one entails it at `strong_entail_min` or more |
| `contradicted` | Not supported, and a story disputes it |
| `unconfirmed` | Neither, or no verifier |

The flags `uncited_sentence`, `unsupported_sentence`, `unsupported_number` and
`contradicted_sentence` go to the log and the export; an uncited claim's numbers
are looked for in every story read. The export also keeps, per
claim, the passage behind its entail and contradict scores and the stories that
dispute it, so a wrong verdict can be traced to what the verifier read.

## Measures of each turn

The page measures each answer with [RAGAS](https://docs.ragas.io) definitions:
faithfulness (supported claims over all claims), context precision (stories that
entail a supported claim, ranked first) and answer relevancy (the model writes a
question from its claims, and the encoder compares it with the reader's). The
turn score is the harmonic mean of faithfulness and answer relevancy, and 0 when
a claim is contradicted. These are logged as `curious-chat.turn.scored` and kept
in the export. Relevancy is self-judged; the
[evaluation](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md)
grades with an independent judge and owns the score to improve.

## Settings

Under `browser` in [`config/curious-chat/settings.json`](../../../config/curious-chat/settings.json),
declared in [`declare-chat-config.ts`](../../../packages/curious-chat/src/declare-chat-config.ts).

| Key | Default | Meaning |
| --- | --- | --- |
| `budgets` | desktop 8 stories, 1600 characters, 8192 tokens, 800 answer; phone 5, 1000, 4096, 600; CPU 4, 800, 3072, 500 | What one answer reads and writes; a reasoning model adds its `reasoning.tokens` to the answer |
| `think` | on | Whether a model that can reason does so before it answers |
| `intent` | on, no reasoning, started with "Intent:"; 128 tokens, 3 searches of 12 words; question 20 words, 200 characters, share 0.6, 3 new words | The planning call: its rules, examples and guards, and the words that decide a question's type |
| `retrieve.candidates`, `retrieve.background_candidates`, `retrieve.similarity_floor` | 40, 0, 0.2 | Stories handed to the reranker from the window and from before it, and the least similar one by meaning |
| `rerank.enabled`, `rerank.keep_logit`, `rerank.keep_margin`, `rerank.weak_stories`, `rerank.mmr_lambda` | true, -5, 8, 2, 0.8 | Reranking, the score below which a story is left out, how far below the best it may score, how many are listed when none reaches the floor, and the share of relevance against new content |
| `rerank.search_keep_logit`, `rerank.search_veto_logit`, `rerank.search_discount` | 0, -10, 1 | The score a story needs against a planned search, the least question score that lets the search admit it, and how much less the search score counts in the ranking |
| `rerank.search_share`, `rerank.older_share` | 0.25, 0.25 | The places stories only a search admits may take, and stories from before the window while a newer one answers |
| `weak_reply` | "I don't know. None of the stories answer that." | What the chat says when no story reaches the floor |
| `cite.min_share`, `cite.margin` | 0.5, 0.15 | When a sentence is re-cited from the stories' words |
| `verify` | entail 0.5, strong entail 0.9, contradict 0.9 by a passage with 0.4 of the claim's words, 4 passages | The verifier's passages and thresholds |
| `metrics` | relevancy on, 40 tokens | The turn's answer relevancy call |
| `prompts` | - | The answer rules, the instruction for each question type and overview, and the small-talk rules |

## Limits

- A model can state what no story says, and nothing withholds it; the check flags
  it in the export. Small models do this more.
- The verifier and the number check read English; the number check reads digits
  and English number words, not every way of writing a figure ("1.4 million"
  against "1,400,000" fails).
- The verifier can miss a fair paraphrase, and it can pass a claim that swaps who
  did what, such as "prosecutors accuse" for a former official's accusation.
- The `verify` thresholds are tuned on claims from a few answers; the other
  thresholds are estimates.

## Design rationale

### The reader sees the whole answer

Showing only the sentences the verifier passed cut answers to fragments and
dropped the reasoning that joins facts: on 186 hand-labelled claims it showed 123
of the 139 true ones and 13 of the 47 false ones. The reader's device picks the
model, so the page cannot rest on a filter that rewrites each model's answer.
The model is not asked to cite; code does, each source is one click away, and the
check feeds the score that picks models and prompts. The cost: a small model's mistake now
reaches the reader. So the checks are listed in their own step, never marked
inside the answer, with a note that the small checking model can be wrong.

### Whole summaries, not picked sentences

Picking the sentences closest to the question dropped the context a reason
needs. Summaries are short, so every device's budget holds several whole.

### A poor match is declined

When no story reached the floor, small models told so still answered, from
memory or unrelated stories. So the chat says it does not know and lists the
closest stories. The cost: a question the stories only partly answer, but score
below the floor on, gets no answer.

### A planned search cannot override the question

A search about a shared name or a later development can match a story whose
full question score says it is off topic. The share cap limits those stories but
does not stop a strongly negative one taking a place. A search-only story must
also pass a question-score veto. The question and search scores already exist,
so the check adds no model call. The cost is that a useful background story just
below the veto is excluded; the threshold is a config value so the production
cases can move it.

### Entailment, not similarity

Similarity says a sentence is about the same thing as a story, not that the
story says it: a reversed fact scores as high as a true one. A natural language
inference model reads both and says whether one follows from the other, or
contradicts it.

### Short passages, not whole stories

Against a whole story of up to 1600 characters, the small verifier missed facts
one sentence states and called true claims contradicted. On 73 claims from five
answers, reading the passages that share a claim's words confirmed 22 against 12,
and the only two it called contradicted were both wrong.

### One strong entailment decides a dispute

Counting the stories that entail a claim against those that contradict it went
wrong both ways: unrelated stories read as contradicting disputed true claims,
and two weak entailments outvoted one clear contradiction. So one strong
entailment carries a disputed claim.

### One prompt for every model

A small model given its own short instructions wrote "I don't know" and then
answered anyway, and, asked to number the stories, wrote "The story number ...".
So every model reads the same instructions, which ask for neither: code numbers
the sentences and declines when no story answers. What differs between models is
in code and in the model files, such as whether a model reasons first. The cost:
the smallest model still sometimes copies the instructions back, and no wording
tested stopped it.

### A two-part question is told to answer each part

A question such as "why did it strike, and who gains?" was answered for its
first part only. The note stays on a narrow margin: on six two-part questions
(Qwen3.8 2B, GPU build on a `macos-15` Apple M1 runner) the faithfulness grader
gave 0.93 with it and 0.81 without, while reading the answers found faults both
ways.

### Searches beside the question

A planned search only adds a ranking, and only once a story answers the question
itself, and takes a share of the places, so a wandering search cannot fill the
answer alone. A small model can lose a name or invent a date, so the guards
reject such lines and the question's own words are always searched.

### Older stories take a share of the places

Background stories run about twice as long as the newest ones, so they score on
more words and could crowd out newer developments. A score that favours newer
stories would push out the causes a "why" needs, so their places are capped
instead.

### A library splits the sentences

The built-in `Intl.Segmenter` breaks after "Mr." and before "U.S. President",
and a broken sentence is checked on its own. compromise's tokenizer entry
(`compromise/one`, MIT, about 90 KB minified, loaded with the chat) keeps those
abbreviations whole. It still breaks after "No.", "Rs." and "Art." before a
number, so those two parts are joined again.

### A fresh prompt, not compressed history

Compressing the conversation with the model would re-read the context on every
pass and summarise summaries. A follow-up's restated question carries its
subject, so the prompt never fills.

## See also

- [How a reader asks the digest](how-a-reader-asks-the-digest.md) - which candidate stories are found.
- [How a reader's browser loads a chat model](how-a-readers-browser-loads-a-chat-model.md) - the chat model, the helpers, and how writing is stopped.
- [How a digest answer suggests the next question](how-a-digest-answer-suggests-the-next-question.md) - what follows an answer.
- [How Kurious is put together](how-curious-chat-is-put-together.md) - the parts and where they run.
- [What the chat models score on the case set](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md) - how good the answers are.
