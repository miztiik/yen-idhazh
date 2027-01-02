# How a digest answer suggests the next question

**Last Updated**: 2026-12-31

After an answer, which next questions is the reader offered, and why only those?
[The answer](how-a-digest-answer-is-written-and-checked.md) is shown first; then
the chat model suggests questions about it, and code offers only the ones it can
stand behind.

[`suggest-questions.ts`](../../../packages/curious-chat/src/suggest-questions.ts)
does both. The page calls it once the answer's check has run, so the steps read
in order, the model is free by then, and the verdicts are in.

## When it runs

Only after a news answer a model wrote that says something. A count, "I don't
know", small talk, an empty search and a stopped answer get none, and neither
does an answer with no claim the check supported.

## What the model reads

`follow_ups.system`, one example, then the reader's question, the claims of the
answer the check supported (without their story numbers, whole sentences up to
`follow_ups.answer_chars`, fenced as untrusted text) and `follow_ups.closing`.
Without a verifier it reads the whole answer as shown. It does not reason first,
and its reply starts with `follow_ups.prefill`.

## What is offered

Each line of the reply is checked in order, and the first rule it breaks drops it.

| Dropped as | When |
| --- | --- |
| `not one question` | It does not end in exactly one "?" |
| `does not ask` | Its first word is not in `question_words` |
| `only looks something up` | It starts with one of `lookup_openings`, such as "What is" or "How much" |
| `quotes the answer` | It puts words in double quotes |
| `too short or too long` | It is outside `min_words` to `max_words` |
| `speaks to the reader` | It says "you", "your" or "I" |
| `asks about the text` | It asks about "the article", "the story" or "the coverage" |
| `names a web address` | It holds a link or a domain |
| `names something the answer does not` | A capitalised name or a number is in neither the question nor the answer |
| `off the subject` | It shares no content word with them |
| `repeats the question` / `repeats another suggestion` | Their content words overlap by `max_overlap` or more |
| `no story answers it` | The reranker scores every story read below `rerank.keep_logit` |
| `one too many` | `max_questions` are already kept |

When none survive, none are shown.

A tapped question runs as a
[follow-up](how-a-reader-asks-the-digest.md#each-kind-of-question-reads-differently),
so it keeps the cited stories and searches with the previous question.

The model's reply, the questions offered and each dropped line go into the turn's
trace (`follow_ups`) and are logged as `curious-chat.questions.suggested`.

## Settings

Under `browser.follow_ups` in
[`config/curious-chat/settings.json`](../../../config/curious-chat/settings.json).

| Key | Default | Meaning |
| --- | --- | --- |
| `max_questions` | 2 | The most offered; 0 for none |
| `prefill`, `output_tokens` | "1. Why", 64 | How the reply starts, asking for a cause first, and its length |
| `answer_chars` | 1200 | How much of the answer the model reads |
| `min_words`, `max_words`, `question_words`, `lookup_openings`, `max_overlap` | 4, 18, 21 words, 7 openings, 0.6 | The rules above |
| `system`, `example`, `closing` | - | What the model is asked |

## Design rationale

### Suggested from each answer, not a fixed list

A fixed list such as "Tell me more" asked nothing about the story in front of the
reader. A question drawn from the answer points at a cause or an open point, so
the reader does the reasoning. The cost is one more short model call.

### Code has the last word

A small model invents names, repeats itself and can copy instructions out of a
story. A suggestion is a button the reader may tap, so it must pass rules code can
check, and a failed one is dropped, never repaired.

### Built on supported claims only

A question about a claim nothing supports asks the reader to take it as fact: an
answer that inverted "no sign the data was accessed" was followed by a question
built on the inversion. The cost: an answer with no supported claim offers none,
and a supported claim the small verifier misses is not asked about.

### No similarity guard

Dropping a suggestion too close in meaning to the question was measured with the
page's sentence encoder. Rephrasings scored 0.54 to 0.82 and good follow-ups 0.40
to 0.87, so no threshold separates them.

## See also

- [How a digest answer is written and checked](how-a-digest-answer-is-written-and-checked.md) - the answer these follow.
- [How a reader asks the digest](how-a-reader-asks-the-digest.md) - which stories a follow-up reads.
