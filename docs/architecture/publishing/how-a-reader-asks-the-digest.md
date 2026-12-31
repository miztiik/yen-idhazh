# How a reader asks the digest

**Last Updated**: 2026-12-31

Which stories does an answer to a question about the digest read? A model in the
reader's browser writes the answer from those stories and no others, so the
choice bounds what the answer can say. [Which model that is, and how it
loads](how-a-readers-browser-loads-a-chat-model.md) is its own page. The
[chat page](#the-chat-page) is where a reader asks; the
[measurement command](../../reference/benchmarks/what-story-choice-finds-for-a-digest-question.md)
measures the choice.

The code is [`packages/curious-chat`](../../../packages/curious-chat). The story
choice reads no file and no network:
[`gather-stories.ts`](../../../packages/curious-chat/src/gather-stories.ts) takes
a reader of month indexes, day payloads and the meaning ranking, which the site
implements with its own loaders and search encoder.

## The chat page

`/curious-chat/` is published, and linked from the reading pages' header, while
`browser.enabled` is true; readers see it under `browser.name`. Nothing a reader
types leaves the device: the question is embedded by the site's search encoder,
and the answer is written by a model in a worker.

It is laid out as a chat app: its own slim bar (the menu, the way home and
"New chat"), where alone on the site the wordmark's gradient drifts slowly, no
site footer, and a question box that stays at the bottom - docked to the
screen's edge on a phone. The bar, the conversation and the box share one column
as wide as `frame.reading_max_px`. The box grows with the question and holds the
model and the send button; Enter sends and Shift+Enter starts a line. It invites
with `browser.placeholder`, and while the reader is in it its outline takes the
wordmark's colours, turning very slowly. The reader's words sit in a tinted
bubble and the answer is read straight off the page. Before the first question it
shows `browser.tagline` under the chat's glyph, then offers the newest day's first
`browser.lead_stories` leading stories, each asking
"What happened: " and its headline, and `browser.suggestions`. Under the newest
answer it offers the
[next questions the model suggests](how-a-digest-answer-suggests-the-next-question.md).

A story's Ask link on a reading page arrives as `?story=<date>/<item id>`. The
page reads that published day and puts "What happened: " and the story's headline
in the box, without sending it. The link carries an address and no words, so a
crafted link cannot put its own text in front of the model.

- Sending the first question loads the model. A chip in the box names the model
  that will answer - Automatic, or the reader's
  [choice](how-a-readers-browser-loads-a-chat-model.md#choosing-a-model) - with
  everything a first answer downloads until this browser holds it, and opens the
  list of models with their sizes and licences. While a download is still to
  come, a suggestion or a leading story fills the box instead of sending, so a
  tap never starts one. The chip turns into the download's progress, and Stop
  cancels it.
- While it works, the page lists each step above the answer, with its time and its
  words streaming in: what the model understood, the searches, what ranking
  picked, numbered in its order with where the search had each, and what it left
  out, what the model was sent, its thinking, what it wrote, then the check. A
  running step names itself from `browser.step_words`, one name every
  `step_word_seconds` seconds. `browser.trace` shows each step `open`, `folded`
  (previewed while it runs) or `hidden`; long text scrolls after `lines` lines.
  An open step folds to its line once the answer ends, unless the reader has
  opened or closed it, and a folded check is coloured by its worst verdict. A
  download shows its share with a bar. The answer then appears as the model
  writes it.
- The answer is the model's own words, with
  [addresses and unread citations removed](how-a-digest-answer-is-written-and-checked.md#what-the-reader-sees).
  The words carry no source numbers. When the answer ends, the stories it cites,
  or every story read when it cites none, are listed under it: open on a wide
  screen, behind an "N sources" pill on a narrow one. Each wears a numbered seal,
  running from red for the first to ice blue for the last. The number is the
  story's place in what the model was given, the same one the picked list, the
  checks and the model's exact words use, so the numbers can skip. Under the
  pointer or keyboard focus its row takes the seal's tint, the seal fills and the
  arrow flies. A count leads with its number. With no story in the window, the
  page names the days searched. A source opens in a new tab, so reading it never
  unloads the chat's model.
- Once a question is asked, the answers and the question box share one centred
  column of reading width.
- Once checked, the check step lists each sentence that states something as
  supported by its story, not found in the stories or contradicted by them, and
  the writing step keeps the model's words as it wrote them. The page shows no
  scores.
- Under each answer, a row holds Copy (the shown words, then each listed source
  with its number and address), the thumbs, with a reason on a thumb down, and how long it
  took: the model by its `name` ("on processor" for a CPU build), the total time
  from the question to the finished answer, the tokens in and out of the planning
  call and the answer together, the writing speed and the time to the first
  word. A count says "No model needed". Only what was measured is shown, and an
  answer that used all its tokens says it was cut off.
- When a question with no dates found nothing, or only stories that do not answer
  it, "Search further back" asks it again over the whole `max_window_days`. A
  failed question offers "Try again".
- A follow-up keeps the last answer's cited stories, and the model restates it
  to stand on its own. Each question gets a fresh prompt, so the model's context
  never fills. "New chat" clears the conversation and what a follow-up reads.
- "Save this conversation", in the newest answer's row, downloads the
  [chat export](../../../packages/curious-chat/src/declare-chat-export.ts),
  which holds each turn's trace and
  [scores](how-a-digest-answer-is-written-and-checked.md#measures-of-each-turn);
  the console logs them too.
- Stop ends a reply early; the words written until then stay, with their sources.
  On the CPU it ends the model's worker, which loads again from the browser's
  cache before the next answer.
- A conversation lasts while the tab is open: reading other pages of the site and
  coming back keeps it, and a reload or "New chat" starts over. A link back
  opens it at the newest turn and the back button at the reader's place. Leaving
  the page takes back a question not yet answered, and its models load again from
  the browser's cache.

An overview reads days newest first and stops once their leads fill the places,
so a long window does not download every day in it.

## Each kind of question reads differently

Rules decide the kind, and the first that matches wins. For a question or a
follow-up, the chat model then
[reads what is asked and plans the searches](how-a-digest-answer-is-written-and-checked.md#query),
and may find that it is only small talk.

| Kind | When | What it reads |
| --- | --- | --- |
| `chat` | Only `small_talk` phrases ("thank you", "who are you"), or the model calls it small talk and no story answers | Nothing. Plain phrases get their configured reply; otherwise the model replies briefly |
| `count` | A count phrase ("how many stories", "how often"). A topic may sit inside it: "how many Nvidia stories" | Every headline in the window holding every topic word. Code writes the sentence, so a model never states a count |
| `follow_up` | An earlier turn, and a follow-up word ("it", "what about"), "why" or "how" alone with no topic word and no date, a question ending on "to" or "about" with no object ("how did they react to - list"), or a tapped suggestion | The new question, the carried earlier ones plus the new, and the model's question and searches. The stories the last answer cited come first, in at most half the places (rounded up) while new matches exist |
| `overview` | An overview phrase ("front page"), or no topic word left | The window's day leads, newest day first, then the highest `rank_score`. Days with too few leads give their other stories, never a second telling of a kept one |
| `question` | Everything else | Meaning ranking over the month index above `retrieve.similarity_floor`, fused with headline words, for the question and the model's question and searches |

**Topic words** are what remains after date words, stop words and the count
phrase. Words written in capitals inside mixed-case text are never stop words, so
"US tariffs" keeps "US" while "tell us" drops "us". Headline matching compares
word stems, so "tariffs" finds "Tariff".

A follow-up carries the conversation's first question and the last two after it
that name a topic or a date, so a long chain never glues every question
together. Only the reader's words are carried: a model's rewrite may echo a
story's title.

A count that points back, such as "how many mention it?", counts the previous
question's topic.

A follow-up keeps cited stories to half the places so that "what about India?"
after six citations still reads India stories. When new matches run short, more
cited stories fill the places.

## Which days it reads

The window is the last `window_days` days ending today (UTC). Date words replace
it, and can reach back `max_window_days` days:

- `today`, `yesterday`; `this`, `last` or `past` `week` or `month`. Weeks run
  Monday to Sunday.
- Month names, a day and a month, and ISO dates. "may", "march" and "august" are
  months only after a date preposition or beside a day or a year, so "may the
  Fed cut?" stays a question.
- "since" runs the named period to today.

Several dates span from the first to the last. Dates wholly outside reach read
nothing. A follow-up that names no date keeps the dates its carried questions
name. Date words
leave the text that is ranked. Weekday names are not read as dates.

What happened in a period is often reported after it, so a question or a
follow-up that says "in" or "during" reads from the period's first day up to
today. A count and an overview keep the named days.

Before today's first publication, a question about today alone reads the newest
published day instead, and the answer says so.

A question or follow-up that names no date can also read up to
`retrieve.background_candidates` stories from before the window, back to
`background_days`, for the background a cause or a forecast needs. That is off
(0), so such a question reads the window alone. A month's index and vectors are
only read when the days reach into it, and each extra day one kept candidate
needs is one more download.

## Settings

[`config/curious-chat/settings.json`](../../../config/curious-chat/settings.json), declared in
[`declare-chat-config.ts`](../../../packages/curious-chat/src/declare-chat-config.ts).

| Key under `browser` | Default | Meaning |
| --- | --- | --- |
| `name`, `tagline`, `suggestions`, `placeholder` | Kurious; Stay Kurious; three questions | What readers call the chat, and what the empty page offers |
| `window_days`, `background_days`, `max_window_days` | 14, 31, 92 | The default window, how far back background reaches, and the oldest day date words reach |
| `trace` | every step open while the answer is made but the model's exact words, 8 lines | Which [steps](#the-chat-page) the page shows, and how |
| `budgets` | [by device](how-a-digest-answer-is-written-and-checked.md#settings) | Stories read after [reranking](how-a-digest-answer-is-written-and-checked.md#rerank), and each summary's characters |
| `retrieve.candidates`, `retrieve.background_candidates`, `retrieve.similarity_floor` | 40, 0, 0.2 | Candidates handed to the reranker from the window and from before it, and the least similar one by meaning |
| `headline_words` | `fuse` | `fill`: headline matches only fill slots meaning leaves empty. `fuse`: both rankings are fused |
| `fusion_k` | 60 | Added to a rank before rankings are fused, so a story in two rankings beats one in one |
| `stop_words`, `overview_words`, `follow_up_words`, `bare_follow_up_words`, `dangling_follow_up`, `count_phrases` | English lists; `why` and `how` alone follow up, as does a question ending on `to` or `about` unless it holds a question word such as `who` | The words the rules read |
| `small_talk` | Greetings, thanks, goodbyes, and questions about the chat | Phrases, each group with the reply shown; `{name}` is the chat's name |

## Limits

- "who?" or "when?" alone, after an answer, names no topic and reads as an
  overview.
- Generic words such as "summary" and "headlines" are stop words, so naming a
  topic with them keeps a question about that topic.
- Questions are read with English word lists and English stemming.

## Design rationale

### Headline words fuse, since a reranker orders them

Without a reranker, fusing headline word matches with the meaning ranking
measured [0.574 recall at 6 against 0.589 for meaning alone](../../reference/benchmarks/what-story-choice-finds-for-a-digest-question.md)
(paired difference -0.015 +/- 0.025, level at 3): common words pulled in other stories. The reranker now orders up to 40 candidates, so fusing only widens what
it can choose from and lets a name or an acronym in; that gain is an estimate.
The evaluation's candidate recall is the number to watch.

### Rules classify, the model only plans

Kind rules are testable word lists, and the word lists are configuration. The
planning call adds searches beside the question's own words, so a bad plan
cannot lose them.

### The parts that are libraries, and the parts that are not

Words are split by the built-in `Intl.Segmenter` and stemmed by
[`stemmer`](https://github.com/words/stemmer) (Porter, MIT, a few kilobytes,
for headline matching across word forms). Date words are a short closed list of
English calendar words read in code: `chrono-node` returns points in time ("last
week" is one day seven days ago), so the calendar ranges would still be written
here, plus its bytes on the reader's page. A retrieval library or vector
database is not used: a few thousand headlines in a bounded window rank
directly.

### Answers are plain text

Model output is never rendered as markdown or HTML: a link or an image in it
would be an injection path for a small gain in layout. The reader's verdicts stay
on the device too, since sending them would need a recipient outside this site
that holds the reader's words.

## See also

- [How a digest answer is written and checked](how-a-digest-answer-is-written-and-checked.md) - the reranking, the prompt, the shown answer and its scores.
- [How a reader's browser loads a chat model](how-a-readers-browser-loads-a-chat-model.md) - the model that writes the answer.
- [How Kurious is put together](how-curious-chat-is-put-together.md) - the parts and where they run.
- [How a reader finds a story](how-a-reader-finds-a-story.md) - archive search, whose encoder and index this reads.
- [Search quality](../../concepts/search-quality.md) - the labelled queries and the recall rule.
- [Repository layout](../../reference/repository-layout.md) - where the package sits.
