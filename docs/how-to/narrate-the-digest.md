# Narrate the day's digest aloud

**Last Updated**: 2026-12-27

How do I hear how each voice model reads today's stories, and compare them?

## Run it

Open the `Narrate digest` workflow and choose **Run workflow**. All inputs are
optional.

| Input | Meaning |
| --- | --- |
| `date` | Digest day, `YYYY-MM-DD`. Blank takes the latest, looking back `lookback_days` from today (UTC). |
| `models` | Comma-separated ids from [models.json](../../config/synthesize-speech/models.json). Blank takes all. |
| `record` | On `main`, land the runner fingerprint and task-performance rows. |

## What it does

1. For each section in [taxonomy.json](../../config/taxonomy.json), takes the
   story whose title and summary are of median length.
2. Reads "section. title. summary" with every chosen model, alternating its
   default female and male voices story by story.
3. [Assesses](../architecture/synthesize-speech.md#assessment) each clip.
4. Runs the [news-reading cases](../../config/narrate-digest/news-reading-cases.json)
   on each model's first default voice: whether numbers, currencies, dates,
   initialisms, units, addresses and names were said.

## What you get

| Where | What |
| --- | --- |
| Run summary, top link | `listen.wav`: every clip, story by story, so models play back to back. |
| Run summary | Runner, per-model speed and quality, every clip with its start time, the narration, what was heard, news-reading results and task performance. |
| `narration-clips` artifact | One WAV per story and model, `report.json` and the summary. |

A model that produces no clip fails the run; one failed clip is reported and the
rest continue. The audio stays in the run's artifacts and is never published.

## Change a model or voice

Edit `default_voices` or add a model in
[models.json](../../config/synthesize-speech/models.json); the
[speech service page](../architecture/synthesize-speech.md#voice-models) says
which models need no code. Story selection, gaps and speed are in
[settings.json](../../config/narrate-digest/settings.json).

## See also

- [speech synthesis service](../architecture/synthesize-speech.md) - models, measurements and assessment.
- [host-metrics.md](../reference/host-metrics.md) - what the fingerprint and task rows hold.
