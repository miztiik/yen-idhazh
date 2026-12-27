# Speech synthesis service

**Last Updated**: 2026-12-27

How does text become speech on the runner, how good is it, and what does the
service report?

`services/synthesize-speech` turns a piece of text into a WAV file with one of
the registered voice models, on the job's own CPU, and answers on loopback. No
text leaves the runner, and no model ships to the browser.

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

## See also

- [api-routing.md](../reference/api-routing.md#current-speech-synthesis-family) - route convention and operations.
- [narrate-the-digest.md](../how-to/narrate-the-digest.md) - the workflow that narrates each day's stories through this service.
- [repository-layout.md](../reference/repository-layout.md) - where the service and its settings live.
