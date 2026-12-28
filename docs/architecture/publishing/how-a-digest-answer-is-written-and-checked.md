# How a digest answer is written and checked

**Last Updated**: 2026-12-28

Once [story choice](how-a-reader-asks-the-digest.md) has found candidate
stories, how does a model in the reader's browser answer from them, and how is
the answer checked before the reader sees it? The
[chat page](how-a-reader-asks-the-digest.md#the-chat-page) calls it, and the
[evaluation](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md)
scores it.

The code is in [`packages/curious-chat`](../../../packages/curious-chat).
`run-chat-turn.ts` runs one turn; each stage is its own module.

## Five stages

| Stage | What happens | Who does it |
| --- | --- | --- |
| Query | Rules decide the kind of question; the chat model adds one search query, kept only when it passes guards | Rules, then the chat model |
| Retrieve | Up to `retrieve.candidates` stories are ranked by meaning and headline words | The search encoder and code |
| Rerank | Each candidate is scored against the question, and the best are kept, one telling of each story | The reranker |
| Reason | The kept stories' sentences closest to the question are picked, and the model writes a draft from those only | The reranker, then the chat model |
| Respond | Each claim of the draft is checked against the stories; only supported claims are shown | The verifier |

A count stops after retrieval: code writes its sentence and no model runs. An
overview keeps the days' leads without reranking. `runChatTurn` takes the
request (question, the previous turn, today's UTC day, how many stories and
evidence sentences) and the services (the model, the encoder, the helper models
and the digest reader), reports each stage as it ends, and returns the answer,
every checked sentence and a trace of each stage. An `AbortSignal` stops the
writing, and the words written until then are checked like any draft.

The reranker and the verifier are two small
[helper models](how-a-readers-browser-loads-a-chat-model.md#the-helper-models)
beside the chat model. Every answer the page shows is written from stories; the
model is never asked from memory alone.

## Query

[Rules decide the kind](how-a-reader-asks-the-digest.md#each-kind-of-question-reads-differently).
For a question or a follow-up, the chat model then writes one search query of at
most `rewrite.output_tokens` tokens from a few examples. A follow-up's call also
reads the previous question and the title of the first story its answer cited,
fenced as untrusted text, so "when does it reopen" can name what "it" is.

The query is used only when it is one line within `max_words` and `max_chars`,
keeps every number and acronym of the question and `keep_topic_share` of its
topic words, adds at most `max_new_words` new words, none a number or a name,
and does not end in a full stop: a statement or a new name is the model
answering from memory. The question's own words are always searched as well, so
a rejected query loses nothing. The export keeps the model's whole reply and why
a query was rejected.
The reranker reads the query when it was kept, and otherwise the question, which
for a follow-up is the previous question and the new one.

## Rerank

The reranker scores each candidate's title and summary against the question, and
the best `stories_per_answer` are kept, one telling of each story. A follow-up
keeps the last answer's cited stories in at most half the places, however they
score. When every kept story scores below `rerank.nothing_found_logit`, and none
was cited before, the turn ends as nothing found and no draft is written. When
the helper models cannot load, the retrieval order stands. On the case set the
best story of an answerable question scored -2.7 or more, and most unanswerable
ones -6.6 or less, so the floor sits between them.

## Reason

The reranker picks the sentences of the kept stories closest to the question, at
least one from each story and the rest above `reason.sentence_logit_floor`, up
to `reason.evidence_sentences`. An overview, and a turn without helpers, reads
each story's first two sentences.

The prompt is a system turn with `prompts.answer_system`, today's date filled
in, and then one user turn: the stories, numbered, each with its title, source,
day and picked sentences, fenced as untrusted text; the question; and the
instruction for a question or an overview. Story text passes through the shared
[source-text cleaner](../contracts/schemas.md) and is joined to one line a field,
and its bracketed numbers become round brackets, so a story can write neither a
new story, a new question nor a citation. The model gets no tools.

A model whose file sets `may_refuse` is also told it may reply with
`not_covered_reply`. Each prompt is fresh: a follow-up carries its subject
through the rewritten question, or else the previous question, not through
history. The prompt is counted with
the model's own tokenizer and cut until the draft fits within `context_tokens`:
first the weakest sentence of a story that has others, then the story ranked
last.

## Respond

The draft is split into sentences with
[compromise](https://github.com/spencermountain/compromise), which keeps
abbreviations such as "Mr." and "U.S." inside their sentence, and a citation
written after the full stop counts for the sentence before it. A leading "Yes,"
or "No,", openers such as "The evidence states that" or "Based on the news
reports,", a copied story credit ("Mint, 25 December 2026"), and words a removed
citation leaves hanging ("as stated in.") are dropped, so what is checked is the
fact. A refusal ("I don't know if ..."), talk about answering ("Okay, here is my
response"), or a line ending in a colon claims nothing.

The verifier is a natural language inference model: for a story's text and a
claim, it says how likely the story entails the claim and how likely it
contradicts it. It reads every claim against the stories it cites, and against
every other story text and evidence sentence near it in meaning
(`verify.premise_similarity_min`). A story disputes a claim when it contradicts
it (`contradict_min`) more strongly than it entails it and reports every figure
the claim states; a story silent on a date cannot contradict it. A figure written
as money ("$96.65", "400 crore rupees") must be money in the story too, so an
exchange rate cannot support a sum sold.

| Verdict | When |
| --- | --- |
| `supported` | Stories entail it (`entail_min`) and hold its figures, and none disputes it or one entails it at `strong_entail_min` or more |
| `contradicted` | Not supported, and a story disputes it |
| `unconfirmed` | Neither, or no verifier |

A supported claim cites the story the model wrote when that story entails it,
and otherwise the story that entails it most, marked `assigned`. A claim naming
a web address or a domain is never supported, so a link a story plants cannot
reach the reader. The flags
`uncited_sentence`, `unsupported_sentence`, `unsupported_number` and
`contradicted_sentence` go to the log and the export.

The page, not the model, says how a turn ended:

| Outcome | When | What the reader sees |
| --- | --- | --- |
| `answered` | At least one claim is supported | The supported claims with their citations |
| `related` | A draft was written and no claim is supported | That the answer could not be confirmed, the `quotes_max` closest sentences, and the stories |
| `nothing_found` | No candidate is near the question | Which days were searched |
| `count` | A count | The count sentence code wrote |

While the model writes, the page shows its draft greyed, as not yet checked:
complete words only, without citation marks, and never a sentence naming a web
address. The checked answer replaces it. Without the verifier no draft is shown,
and nothing unchecked stays.

## Measures of each turn

After the answer is shown, the page measures it with
[RAGAS](https://docs.ragas.io) definitions: faithfulness (supported claims over
all claims), context precision (stories that entail a supported claim, ranked
first) and answer relevancy (the model writes a question from its claims, and
the encoder compares it with the reader's). The turn score is the harmonic mean
of faithfulness and answer relevancy, and 0 when a claim is contradicted. These
are logged as `curious-chat.turn.scored` and kept in the export. Relevancy is
self-judged; the [evaluation](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md)
grades with an independent judge and owns the score to improve.

## Settings

Under `browser` in [`config/curious-chat/settings.json`](../../../config/curious-chat/settings.json),
declared in [`declare-chat-config.ts`](../../../packages/curious-chat/src/declare-chat-config.ts).

| Key | Default | Meaning |
| --- | --- | --- |
| `context_tokens` | 4096 | Tokens one prompt and its draft may use |
| `output_tokens` | answer 300 | The most tokens the answer call writes |
| `rewrite` | on; 32 tokens, 20 words, 200 characters, share 0.6, 3 new words | The search query, its guards, its rules and examples |
| `retrieve.candidates`, `retrieve.similarity_floor` | 30, 0.2 | Stories handed to the reranker, and the least similar one by meaning |
| `rerank.enabled`, `rerank.nothing_found_logit` | true, -5 | Reranking, and the score below which nothing was found |
| `reason.evidence_sentences`, `reason.sentence_logit_floor` | desktop 8, phone 6, cpu 6; -8 | Sentences the model reads |
| `verify` | entail 0.5, strong entail 0.9, contradict 0.7, similarity 0.35 | The verifier's thresholds |
| `quotes_max` | 2 | Sentences quoted when no claim is supported |
| `metrics` | relevancy on, 40 tokens | The turn's answer relevancy call |
| `prompts` | - | The answer rules and the refusal and overview instructions |
| `not_covered_reply` | The stories do not cover this. | What a model that may refuse writes |

## Limits

- The verifier and the number check read English; the number check reads digits
  and English number words, not every way of writing a figure ("1.4 million"
  against "1,400,000" fails).
- The verifier can miss a fair paraphrase, so a true claim is left out, and it
  checks that the stories say a claim, not that the claim answers the question.
- It can pass a claim that swaps who did what, such as "prosecutors accuse" for
  a former official's accusation.
- The `verify` thresholds are tuned on claims from the case set; the other
  thresholds are estimates.

## Design rationale

### The page says how a turn ended

A small model writes "the stories do not cover this" and then answers anyway, or
says someone is "still alive" above stories reporting his death. So the outcome
is code: only claims a story entails are shown, and the page states what
happened. Only a model that refuses well is told it may refuse.

### A grey draft, then only what held up

The check needs the whole draft, so the answer can come only after the model has
stopped writing, and a long silent wait reads as a stall. So the draft shows as
it is written, greyed to read as unchecked, and what the stories do not support
fades away instead of staying. A sentence naming a web address never shows, even
in grey.

### Entailment, not similarity

Similarity says a sentence is about the same thing as a story, not that the
story says it: a reversed fact scores as high as a true one. A natural language
inference model reads both and says whether one follows from the other, or
contradicts it.

### One strong entailment decides a dispute

Counting the stories that entail a claim against those that contradict it went
wrong both ways: unrelated stories read as contradicting hid true claims, and two
weak entailments outvoted one clear contradiction. The rules were compared on 186
claims from case-set answers on which they disagreed, each labelled by hand. This
one shows 123 of the 139 true claims and 13 of the 47 false ones; counting, with
unrelated text read from a similarity of 0.15, showed 74 and 41.

### A query beside the question

The model's search query only adds a ranking. A small model can lose a name or
invent a date, so the guards reject such queries and the question's own words
are always searched.

### A library splits the sentences

The built-in `Intl.Segmenter` breaks after "Mr." and before "U.S. President",
and a broken sentence is checked and cited on its own. compromise's tokenizer
entry (`compromise/one`, MIT, about 90 KB minified, loaded with the chat) keeps
those abbreviations whole. It still breaks after "No.", "Rs." and "Art." before
a number, so those two parts are joined again.

### A fresh prompt, not compressed history

Compressing the conversation with the model would re-read the context on every
pass and summarise summaries. A follow-up's rewritten question carries its
subject, so the prompt never fills.

### No answer from the model's memory

A small model cannot be trusted to mark which of its sentences came from memory,
its memory is older than the news, and nothing can check it. So every claim shown
comes from a story, and a question the stories cannot answer says so.

## See also

- [How a reader asks the digest](how-a-reader-asks-the-digest.md) - which candidate stories are found.
- [How a reader's browser loads a chat model](how-a-readers-browser-loads-a-chat-model.md) - the chat model, the helpers, and how writing is stopped.
- [What the chat models score on the case set](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md) - how good the answers are.
