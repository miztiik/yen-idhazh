# Speech synthesis service

**Last Updated**: 2026-12-29

How does text become speech on the runner, how good is it, and what does the
service report?

`services/synthesize-speech` turns a piece of text into a WAV file with one of
the registered voice models, on the job's own CPU, and answers on loopback. No
text leaves the runner. The published site does not call it: its Listen buttons
run a smaller model in the reader's browser ([below](#on-the-published-site)).

```mermaid
flowchart LR
  caller[Caller in the same job] -->|dated routes, loopback| api[synthesize-speech]
  registry[config/synthesize-speech/models.json] --> api
  hub[model hub] -->|files of one commit| api
  api --> phonemes[text to phonemes]
  phonemes --> engine[ONNX engine]
  engine --> answer[WAV and measurements]
```

The paths are in [api-routing.md](../reference/api-routing.md#current-speech-synthesis-family),
and the request and response schemas in
[declare-speech-contracts.ts](../../services/synthesize-speech/src/declare-speech-contracts.ts).

## Voice models

[models.json](../../config/synthesize-speech/models.json) is the only list of
models. Each entry names its repository, revision, licence, engine and voices,
and which voices a caller uses by default.

| Model | How it runs |
| --- | --- |
| `kokoro-82m-v1.0` | The original Kokoro-82M at full precision: one ONNX file, and a style file per voice. |
| `mesm-tts` | One small ONNX file per voice. Its British voices read American phonemes. |
| `paradee-8m-v1.3` | One int8 ONNX file for all voices; a voice is a number. Distilled from Kokoro-82M. |
| `nano-edge-tts` | Three ONNX graphs, fed part-of-speech tags, a voice vector and seeded noise. |

Swapping a model or voice is a config change while an engine covers its inputs.
The `single-graph` engine covers phoneme ids and speed in, waveform out, with an
optional voice number or style file; `nano` covers the three-graph form. A model
with other inputs needs a new engine file.

The first run downloads each model's files into `cache_dir`, under the commit
they came from, and every response names that commit.

## Text to phonemes

`misaki-js` writes phonemes with the British or American dictionary each voice
was trained on. A word neither holds is guessed by a small network and listed in
`guessed_words`. Each sentence is one model call; a sentence longer than the
model's window is cut after its last comma-like mark that fits. A sentence
shorter than the model's `min_phonemes` is read with its neighbour, because
Kokoro-82M garbles very short inputs.

## Measurements

| Field | Meaning |
| --- | --- |
| `model_load_ms` | Download, parsing and session start; 0 when the model was already loaded. |
| `phonemize_ms`, `synthesis_ms`, `total_ms` | Text to phonemes, model calls, and both with audio shaping. |
| `first_chunk_ms` | Until the first sentence's audio existed. |
| `times_faster_than_real_time` | Audio seconds per second of `total_ms`. |
| `words_per_minute` | Speaking pace of the finished audio. |
| `signal.peak_dbfs`, `signal.rms_dbfs` | Loudest sample and average level, in decibels below full scale. |
| `signal.clipped_share` | Share of samples at full scale. |
| `signal.silence_share`, `signal.longest_pause_s` | Quiet frames below `silence_dbfs`, and the longest one inside the speech. |

## Assessment

`assess-speech` judges any mono WAV against the text it should say.

| Field | Meaning |
| --- | --- |
| `transcript` | What Whisper base.en heard. A long recording is cut at its quietest pauses into parts the recogniser reads whole. |
| `word_error_rate`, `misheard_words` | Words not heard, compared by sound, so "80%" matches "eighty percent" and "colour" matches "color". |
| `said_as_expected` | With `spoken_forms`, whether every sound of one acceptable reading was heard, in any order; initialisms count letter by letter. |
| `naturalness` | UTMOS's predicted listener score, 1 to 5. |
| `words_per_minute`, `signal` | As above, measured again on the file. |
| `verdict`, `reasons` | `review` when a limit in `assessment.thresholds` is broken. |

A naturalness score is a model's estimate and a transcript is one recogniser's
hearing: both rank models and catch faults, and neither replaces listening.

## Running it

```bash
bun install --frozen-lockfile --cwd packages/common-contracts
bun install --frozen-lockfile --cwd services/serve-pipeline-apis
bun install --frozen-lockfile --cwd services/synthesize-speech
bun run --no-install services/synthesize-speech/src/serve-speech-api.ts
```

Port, size limits, threads, the silence floor, the assessment models and the
listening limits are in
[settings.json](../../config/synthesize-speech/settings.json).

## Local browser trial

Run the frontend development server:

```bash
npm --prefix frontend run dev
```

Then open `http://127.0.0.1:5173/speech-lab.html`. The page is served only by
Vite's development middleware and is not present in the static build. Choose a
local `digest.json`, or load one named UTC day from the checkout. It reads one
selected file and never walks the digest archive.

Stories are read by one of four British voices: Maeve (the default), Edwin,
Bryony or Hugh. Mix, on by default, changes voice after a random run of stories
heard to the end. It fetches the next voice only after the current one finishes
a story, and only rotates downloaded voices when the browser asks to save data.
Picking a voice turns Mix off; the choice is remembered on the device.

Nothing downloads until a reader presses Listen. The first listen fetches about
7.8 MB: 2 MB of engines, dictionaries and tuning, and the 5.8 MB Maeve voice. Each
further voice adds 5.8 to 6.9 MB, compared with nothing for the published
native-speech control. The files are kept in the browser's Cache Storage.

A module worker runs the voice publisher's WebAssembly engine. Each word's
sounds come from misaki's two US English dictionaries, the word list the voices
were trained on. An unlisted word in capitals is spelled out ("UK", "IMF"); any
other unlisted word is read by eSpeak NG, as on the publisher's own page. Each sentence
becomes one audio clip with that voice's published pause and loudness tuning,
played by an `<audio>` element so a speed change keeps its pitch. The voice
reports no word timings, so the word to highlight is estimated from the sounds
each word holds. No story text leaves the tab.

Where a voice cannot be downloaded or run, the browser's own voice reads the same
sentences, with the same player. Picking a voice in the player tries the
downloaded voices again.

While a story plays, a player docked to the bottom of the screen draws the sound
wave of the sentence being read, filling as it plays, above say again, play or
pause, next story, speed, voice and autoplay. Speed has a slower and a faster
button either side of the current value; pressing the value opens a wheel of
every speed that rolls up and down. A narrow phone keeps the value alone, so
nothing covers Next. A thin ring round Play, and round
the button that started the story, has one arc for each of the story's sentences
(its title is the first) and fills the current arc as that sentence is read. The
story's button also shows five bars that move with the voice, two tall ones
either side of a lower middle and short edges, and a pause glyph under the
pointer. Each sentence's loudness is measured once from its samples, so drawing
costs under a millisecond a frame. The browser's own voice cannot be measured:
the bars breathe, and the line and the arc fill word by word. The keyboard works
too: Space or K, the left and right arrows for sentences, P and N for stories,
minus and equals for speed, and Escape to close. Keys never act while the reader
is typing, choosing in a menu or pressing a focused button.

The sentence being read is highlighted and its current word boxed. The
page scrolls to keep the sentence in view until the reader scrolls by hand;
**Back to reading** in the player returns. Clicking or tapping a sentence while
the player is open reads from there.

The voices, Mix run, speeds, prefetch, cache name and download address live in
[browser.json](../../config/synthesize-speech/browser.json). The shared schema
refuses insecure addresses and unsafe paths before the page can start.

## On the published site

Each card's **Listen** button opens the player, which reads the page's stories
from that card on, in the order it shows them; the speaker beside **Top stories**
reads just those. Nothing loads until a press: the player is its own chunk, and
the voice downloads on the first one, its size shown while it arrives. Reading
carries on while the reader moves between the home page, a day and its sections
for the same day, and stops on any other page. A story the pager has not drawn
yet is drawn when the voice reaches it.

Where the voices cannot run or download, the browser's own voice reads in the same
player, and if the player itself cannot load, it reads that one story. With no
voice at all, the buttons do not appear. `"enabled": false` leaves only the
browser's voice.

The page's content-security policy admits the voice hosts named in `browser.json`,
locally made audio and, from another host, the one eSpeak NG file it names.

## Design rationale

The service calls `onnxruntime-node` itself because no TypeScript speech library
runs all three model forms. Text to phonemes uses `misaki-js` rather than eSpeak
NG: the voices were trained on misaki's phonemes, and eSpeak NG is GPL-3.0.

Words are compared by sound rather than spelling because a recogniser writes
numbers as digits and British words in American spelling, which would read as
errors the voice never made. Whisper runs through transformers.js; its
`onnxruntime-node` is the service's one copy, forced by an override.

One model is held at a time and requests take turns, so memory stays bounded and
each model's timings are its own.

Revisions follow each publisher's branch instead of pinning a commit. The commit
is recorded with every response, so a change in a voice is traceable to the
files that made it.

The browser player runs one script it did not commit, eSpeak NG. The publisher's
small drivers are copied into `frontend/src/lib/speech/vendor/` by
`frontend/scripts/vendor-speech-runtime.ts`, so a change in them arrives as a
diff. eSpeak NG is GPL-3.0 and neither this repository nor the site ships it: the
reader's browser fetches it from the versioned address in `browser.json`, and the
policy admits only that file. It runs in the voice worker, which cannot touch the
page and can reach only the hosts the policy names. Voices, dictionaries and
WebAssembly stay on the publisher's host and follow its branch. That WebAssembly
is fetched code, so the committed drivers start it with no imports: it can compute
on the bytes it is given and nothing else, with no route to the network or the
page. Cache Storage is needed because that host serves the files with `no-store`.
One voice is held in memory at a time, and a voice the listener has not picked
or earned through Mix is never downloaded. The host's older American voice was
dropped after listening to it; the four British voices are also the ones the
service already tunes.

Words outside the dictionaries go to eSpeak NG, as on the publisher's own page. If
eSpeak cannot load (its host is blocked, or the browser cannot unpack it), the same
voice keeps reading and the publisher's compact model guesses those words instead,
downloaded only then. That model is not the word list: it keeps only the words its
guesser gets wrong, so on its own it read "UK" as a word.

The voice worker starts from a `blob:` URL, so the page's content-security policy
bounds where it can reach; GitHub Pages sends no policy with the worker's own
script. The voice cache is named outside the offline worker's `idhazh-` prefix,
because that worker clears every such cache on each new build, and the schema
refuses a name that would bring it back.

The ring and the wave answer different questions, so both stay: the ring says how
many sentences the story has and how many are read, and the wave shows only the
sentence sounding now.

## See also

- [api-routing.md](../reference/api-routing.md#current-speech-synthesis-family) - route convention and operations.
- [narrate-the-digest.md](../how-to/narrate-the-digest.md) - the workflow that narrates each day's stories through this service.
- [repository-layout.md](../reference/repository-layout.md) - where the service and its settings live.
