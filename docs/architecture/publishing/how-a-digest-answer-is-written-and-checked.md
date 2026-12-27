# How a digest answer is written and checked

**Last Updated**: 2026-12-26

Once [story choice](how-a-reader-asks-the-digest.md) has picked the stories,
how does a model write an answer from them, and how is that answer checked
before a reader sees it? The
[chat page](how-a-reader-asks-the-digest.md#the-chat-page) calls it, and the
[evaluation](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md)
scores it.

The code is in [`packages/curious-chat`](../../../packages/curious-chat):
`build-answer-prompt.ts`, `check-answer.ts` and `run-chat-turn.ts`.

## One turn

`runChatTurn` writes one answer:

| Question kind | Who writes the answer |
| --- | --- |
| `count` | Code writes the headline count; no model runs |
| Any kind with no story chosen | Code writes `not_covered_reply`; no model runs |
| Everything else | The model, from a fresh prompt, then the sentence checks |

It takes the model, a sentence encoder (`Embed`: text to the unit vector of the
encoder that built the committed search vectors) and the settings. The model is
anything that answers messages and counts their tokens, such as the model
[in its worker](how-a-readers-browser-loads-a-chat-model.md). An `AbortSignal`
stops the writing, and the words written until then are checked like any answer.

A separate memory call, `recallFromMemory`, run only when asked for, answers the
question from the model's own memory. It reads no story, so what it says is
memory by construction, and the page labels it as such.

## The prompt

Each question gets a fresh prompt, so a long conversation never fills the
context: a system turn with the rules (`prompts.answer_system`), then one user
turn with, in order:

1. The stories, numbered in the order story choice gave them and fenced as
   untrusted text.
2. The last two questions, when there are any.
3. The last answer's sentences that passed every check, fenced the same way.
4. The question, then `prompts.answer_instruction`, or `overview_instruction`
   for an overview. Both ask for the story number on each sentence.

Each story is its title, source, day and summary, capped together at
`story_chars_max`, passed through the shared
[source-text cleaner](../contracts/schemas.md) and joined to one line a field,
so a story can write neither a new story nor a new question. Bracketed numbers
inside story text become round brackets, so only the page's numbering names a
citation. The model gets no tools.

The prompt is counted with the model's own tokenizer and cut until it leaves
room for the answer within `context_tokens`: first the last answer's sentences,
then the oldest question, then the story ranked last.

## The checks

The answer is split into sentences with
[compromise](https://github.com/spencermountain/compromise), which keeps
abbreviations such as "Mr." and "U.S." inside their sentence. A citation
written after the full stop counts for the sentence before it. A refusal, or a
line ending in a colon, states nothing and is not checked. Every other sentence
is a claim.

A claim the model cited no story for is cited by the page: the closest story
that reaches `support_floor`, preferring one that holds the sentence's figures.
The sentence is marked `assigned` and keeps its flag, so a reader can see the
page chose it. Similarity is the dot product of the sentence's vector with the
story's committed search vector; a story with none is never chosen. When another
story given is `citation_move_margin` closer than a written citation, reaches
`support_floor` and holds the sentence's figures, the citation moves there: a
small model can write the right fact with the wrong number.

| Flag | When |
| --- | --- |
| `uncited_sentence` | The model cited no story of the prompt. A number that names no story is dropped |
| `unsupported_number` | One of its figures is in no story it cites. A story's number words count, so "three" supports "3" |
| `unsupported_sentence` | It is less similar than `support_floor` to every story it cites |

`supportedSentences` gives the claims with no flag, which is what a follow-up
question carries of an answer.

An answer is a refusal when it says the stories do not cover the question, in
one of a short list of English phrasings, and claims nothing else. "The stories
do not say why, but ..." is a claim.

## Settings

Under `browser` in [`config/curious-chat/settings.json`](../../../config/curious-chat/settings.json),
declared in [`declare-chat-config.ts`](../../../packages/curious-chat/src/declare-chat-config.ts).

| Key | Default | Meaning |
| --- | --- | --- |
| `context_tokens` | 4096 | Tokens one prompt and its answer may use |
| `output_tokens` | answer 300, memory 300 | The most tokens each call writes |
| `prompts` | - | The system rules, the instruction for a question and for an overview, and the memory call's rules |
| `not_covered_reply` | The digest stories do not cover this. | What the model is asked to write, and code writes, when the stories do not answer |
| `support_floor` | 0.3 | Below this similarity a sentence is flagged, and no story is assigned |
| `citation_move_margin` | 0.15 | How much closer another story must be to take a citation |

## Limits

- The number check reads digits and English number words, not every way of
  writing a figure ("1.4 million" against "1,400,000" is flagged).
- Similarity cannot tell a reversed fact from a true one, so an assigned or
  unflagged citation says the story is about the same thing, not that it says so.
  The [evaluation](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md)
  grades faithfulness and relevance per model.

## Design rationale

### The floor comes from the evaluation

In the [evaluation](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md),
9 in 10 claims a model cites to the story that answers them are at least 0.33
similar to it, and for Gemma 4, 9 in 10 similarities to stories that do not
answer stay under 0.29, so `support_floor` sits between them.

### The page cites what the model did not

A small model sometimes writes a sentence with no story number. Showing it bare
leaves the reader nothing to check it against; the closest story, when close
enough, is where it most likely came from. The mark `assigned` and the flag keep
the page's guess apart from the model's own citation.

### A library splits the sentences

The built-in `Intl.Segmenter` breaks after "Mr." and before "U.S. President",
and a broken sentence is checked and cited on its own. compromise's tokenizer
entry (`compromise/one`, MIT, about 90 KB minified, loaded with the chat) keeps
those abbreviations whole.

### A fresh prompt, not compressed history

Compressing the conversation with the model would re-read the context on every
pass and summarise summaries. A fresh prompt carries the last two questions and
the last answer's confirmed sentences, so it never fills. Compression earns its
cost only if answers must recall more than two turns.

### Memory is a separate call

A small model cannot be trusted to mark which of its sentences came from memory.
A call that sees no story is memory by construction.

## See also

- [How a reader asks the digest](how-a-reader-asks-the-digest.md) - which stories the model reads.
- [How a reader's browser loads a chat model](how-a-readers-browser-loads-a-chat-model.md) - the model that writes, and how it is stopped.
- [What the chat models score on the case set](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md) - how good the answers are.
