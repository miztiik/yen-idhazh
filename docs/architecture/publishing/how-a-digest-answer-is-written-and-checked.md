# How a digest answer is written and checked

**Last Updated**: 2026-12-26

Once [story choice](how-a-reader-asks-the-digest.md) has picked the stories,
how does a model write an answer from them, and how is that answer checked
before a reader sees it? No page calls this yet; the
[evaluation](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md)
is its one caller.

The code is in [`packages/digest-chat`](../../../packages/digest-chat):
`build-answer-prompt.ts`, `check-answer.ts` and `run-chat-turn.ts`.

## One turn

| Question kind | Who writes the answer |
| --- | --- |
| `count` | Code writes the headline count; no model runs |
| Any kind with no story chosen | Code writes `not_covered_reply`; no model runs |
| Everything else | The model, from a fresh prompt, then the sentence checks |

A separate memory call, run only when asked for, answers the question from the
model's own memory. It reads no story, so what it says is memory by
construction, and the page labels it as such.

## The prompt

Each question gets a fresh prompt, so a long conversation never fills the
context:

1. A system turn with the rules.
2. When the last answer had unflagged sentences: a user turn with the last two
   questions, then an assistant turn with those sentences.
3. A user turn: the stories, numbered in the order story choice gave them and
   fenced as untrusted text, then the question, then the instruction for its
   kind.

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
is a claim:

| Flag | When |
| --- | --- |
| `uncited_sentence` | It names no story of the prompt. A number that names no story is dropped |
| `unsupported_number` | One of its figures is in no story it cites. A story's number words count, so "three" supports "3" |
| `unsupported_sentence` | It is less similar than `support_floor` to every story it cites |

Similarity is the dot product of the sentence's MiniLM vector with the story's
committed search vector. When another story given is `citation_move_margin`
closer and holds the sentence's figures, the citation moves there: a small model
can write the right fact with the wrong number.

An answer is a refusal when it says the stories do not cover the question, in
one of a short list of English phrasings, and claims nothing else. "The stories
do not say why, but ..." is a claim.

## Settings

Under `browser` in [`config/digest-chat.json`](../../../config/digest-chat.json),
declared in [`declare-chat-config.ts`](../../../packages/digest-chat/src/declare-chat-config.ts).

| Key | Default | Meaning |
| --- | --- | --- |
| `context_tokens` | 4096 | Tokens one prompt and its answer may use |
| `output_tokens` | answer 600, memory 300 | The most tokens each call writes |
| `prompts` | - | The system rules, the instruction for a question and for an overview, and the memory call's rules |
| `not_covered_reply` | The digest stories do not cover this. | What the model is asked to write, and code writes, when the stories do not answer |
| `support_floor` | 0.3 | Below this similarity a sentence is flagged |
| `citation_move_margin` | 0.15 | How much closer another story must be to take a citation |

## Limits

- The number check reads digits and English number words, not every way of
  writing a figure ("1.4 million" against "1,400,000" is flagged).
- Similarity cannot tell a reversed fact from a true one; the evaluation's
  faithfulness score is the check for that.

## Design rationale

### The floor and the margin come from the case set

On the case set, a sentence's similarity to the story that answers it starts
around 0.4 and its similarity to stories that do not answer stays under 0.3 for
all but a few, so `support_floor` sits between them.

## See also

- [How a reader asks the digest](how-a-reader-asks-the-digest.md) - which stories the model reads.
- [How a reader's browser loads a chat model](how-a-readers-browser-loads-a-chat-model.md) - the model that writes.
- [What the chat models score on the case set](../../reference/benchmarks/what-the-chat-models-score-on-the-case-set.md) - how good the answers are.
