# Compare illustrations for selected digest stories

**Last Updated**: 2026-12-07

Article illustrator compares drafts for selected digest stories. Each model
receives the same short scene, seeds and canvas. The output is one offline
review, not a digest update.

## Run on hosted workers

Dispatch **Article illustrator**. Set **Images per model** in the
Run workflow form, or pass the numeric input with `gh`:

```powershell
gh workflow run article-illustrator.yml --ref main -f images_per_model=1
```

The configured default is one image per model; the trial accepts up to
five. Preparation selects exactly one of the ten reviewed headline scenes
from [the prompt catalog](../../config/article-illustrator/prompts/headlines.json).
That selection is independent of the day the run starts. All models share
the prompt and one seed per image number. The run sends no article summary,
sets no specific colors and accepts no private briefs.

FLUX.2 klein 4B, Animagine XL 4.0, SDXL-Lightning 4-step and SDXS-512
DreamShaper each get a separate CPU job and a 512 x 512 image. Only their
own pinned weights are staged. The Lightning preset uses the four trailing
training timesteps and no classifier-free guidance (scale 1 in this
runtime); the settings carry the corresponding sigma schedule for the
SDXL scaled-linear betas. A common seed does not imply common noise across
models. No RAM reserve is enforced; the worker records memory without
refusing or interrupting work based on it. Time limits still apply.

Open the `.html` artifact linked in the Actions summary. It is uploaded
as one file, without a ZIP. The summary lists the result, elapsed minutes
and last observed phase for each attempt; it does not embed the images.
Elapsed time starts at request submission, not server startup. Medians
include only completed images. Expand the HTML evidence for the worker
CPU, peak resident memory when observed, tensor-load markers and exit.
Verbose server output is reduced to safe counters; raw logs are not
published. Separate worker clocks cannot prove sampling overlap.

The prepare runner, each model runner, and the report runner each capture
an opening hardware fingerprint through the existing TypeScript machine
API. The prepare job fixes the UTC ledger day before the jobs fan out. The
report job checks each file's run, attempt and model task, then commits the
original Parquet files to `state/raw/host-fingerprint/` on `main` in one
delivery. A render failure does not discard its opening capture. Missing
captures are reported alongside any verified rows; the HTML review remains
independent of ledger delivery. Dispatches from other refs retain the
capture artifacts but do not write to `main`.

The report and short-lived handoffs are downloadable by repository readers.
A failed worker does not hide a successful peer. Rerun all jobs, not only
failed jobs: versioned handoffs are scoped to one source revision and run
attempt. Older reports still open as HTML; older saved handoffs are not
inputs to a new attempt.

The settings reader still accepts the first trial's configuration. It
keeps those model pins and sampling settings, discards the retired memory
reserve, and maps the old model labels to their names.

## Prepare the local runtime

Install the locked Bun dependencies from the repository root:

```powershell
bun install --frozen-lockfile --cwd .\tools\article-illustrator
```

Put the pinned CPU release's `sd-server` and its companion libraries in
`backend/var/article-illustrator/assets/runtime/`. The committed binary
pins are for Windows x64 and Linux x64; the Linux release targets Ubuntu
26.04. Put the model components in `assets/`, using the local names in
[settings.json](../../config/article-illustrator/settings.json).
The settings identify each revision, expected byte count and SHA-256.
Rename the FLUX VAE from `vae/diffusion_pytorch_model.safetensors` to
`flux2-vae.safetensors` when staging it. Use an operator-owned directory
and local CPU build. `--assets-root` points to another staged local
directory if needed. The tool does not download or substitute assets.

For hosted timing, use the workflow instead of comparing it to four
models sharing a desktop. The optional local command uses its existing
named digest intake, not the random headline trial.

## Select and run a batch

From the repository root:

```powershell
bun run .\tools\article-illustrator\run.ts --count 5 --prompt stick-figure
```

The default sample uses the first five items from today's UTC edition. It
tries yesterday when today's is missing or has too few items, and keeps
one edition per run. Use `--date YYYY-MM-DD` to name one edition, or
`--digest-root` to point to a locally staged digest tree. Repeat
`--item-id` instead of `--count` to select exactly those items in the
given order. The default limit is ten items. Malformed editions and
missing explicit selections are errors, not reasons to pick another item.

The input evidence uses up to 300 words of each existing summary. Shorter
summaries are kept as written, longer ones are clipped for the comparison,
and the published summary is untouched. The image prompt is shorter than
the excerpt; its exact text and hash are printed in the HTML report.

## Change the prompt

Edit a text template in `config/article-illustrator/prompts/`, or add
another named entry to `prompts` in `settings.json` and select it with
`--prompt` in the local command. The neutral profiles accept `{{title}}` and `{{excerpt}}`.
A template is one line of plain text; use each placeholder at most once.
The run resolves one instance per story before starting the workers.
A prompt change applies to the next run, never to just one model.

For hosted runs, edit the shared color template or an individual scene in
the headline catalog. Record the source edition, revision and digest hash
when replacing the set. Keep the scene short and preserve distinctions
such as a patent proposal versus a product already in use.

Policy satire requires an editor-written brief for a specific selected
story. Pass a local JSON array with `--briefs`. Replace the example ID,
scene and supporting text with material from the selected item:

```json
[
  {
    "item_id": "policy-01",
    "kind": "policy-satire",
    "prompt": "policy-cartoon",
    "scene": "Fictional riders shelter under a giant umbrella shaped like a fare cap.",
    "support": "capped the bus fare"
  },
  { "item_id": "policy-02", "kind": "hold" }
]
```

Satire profiles accept `{{scene}}`. The tool checks that `support` is
verbatim in the bounded summary; that does not make an imagined scene
factual. Aim the joke at the policy, not people affected by it. Hold
anything that could be mistaken for a real scene or quote.

## Read a local report

Find the path in the command's final JSON line. The single HTML file lives
under ignored `backend/var/article-illustrator/runs/`. Its name starts with
UTC run time and includes the run ID, job and task. Open it locally:
the pictures are embedded, the exact inputs and model details are
expandable, and the report makes no network requests.

Exit `0` means all requested images were returned and overlap was
observed during sampling. Exit `1` means the report is useful but does
not qualify the batch: a partial or empty result, unverified overlap, or
incomplete cleanup. Exit `2` means invalid input or report write failure.
Compare the images as illustration drafts; even a completed batch is
not a model ranking or approval to publish.

## Design rationale

Authenticated loopback workers keep prompt bytes out of shell arguments
and do not send them to an external inference service. The native runtime
owns inference and image encoding. The TypeScript caller uses Zod to
validate inputs and handoff files and `pngjs` to validate returned PNGs
before embedding them. Both are exclusive to the operator tool; neither
adds bytes to the published site.
