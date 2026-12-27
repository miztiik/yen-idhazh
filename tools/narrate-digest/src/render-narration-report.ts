/** How does one narration run read as a job summary? */
import type { HostHardwareRow, TaskPerformanceRow } from "@idhazh/common-contracts";
import type { ReadingResult } from "./check-news-reading";
import type { NewsReadingCase } from "./declare-narration-config";
import type { Clip, SpeechModelListing } from "./narrate-stories";

export type NarrationReport = {
  digest_day: string;
  speed: number;
  empty_sections: string[];
  models: SpeechModelListing[];
  clips: (Clip & { start_s: number | null })[];
  cases: NewsReadingCase[];
  news: ReadingResult[];
  host: HostHardwareRow | null;
  tasks: TaskPerformanceRow[];
};

// Story text and transcripts are untrusted: none of it may become markup, a link or a table break.
export const escapeText = (value: string) =>
  value.replace(/\s+/g, " ").trim().replace(/[&<>"'|[\]()*_`~#!\\]/g, char => `&#${char.charCodeAt(0)};`);

const link = (label: string, url: string) =>
  /^https?:\/\//i.test(url) ? `[${escapeText(label)}](${encodeURI(url).replace(/\(/g, "%28").replace(/\)/g, "%29")})` : escapeText(label);
const fixed = (value: number | null | undefined, digits = 1) => (value == null ? "-" : value.toFixed(digits));
const percent = (share: number | null | undefined) => (share == null ? "-" : `${(share * 100).toFixed(1)}%`);
const clock = (seconds: number | null) =>
  seconds == null ? "-" : `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
const table = (head: string[], rows: string[][]) => [row(head), row(head.map(() => "---")), ...rows.map(row)].join("\n");

function known(values: (number | null | undefined)[]): number[] {
  return values.filter((value): value is number => typeof value === "number").sort((a, b) => a - b);
}
function median(values: (number | null | undefined)[]): number | null {
  const sorted = known(values);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
function mean(values: (number | null | undefined)[]): number | null {
  const numbers = known(values);
  return numbers.length ? numbers.reduce((total, value) => total + value, 0) / numbers.length : null;
}

const voiceName = (clip: Clip) => `${clip.voice.id} (${clip.voice.gender})`;
const passedCases = (news: ReadingResult[], model: string) => {
  const own = news.filter(result => result.model === model);
  return own.length ? `${own.filter(result => result.said).length}/${own.length}` : "-";
};

function renderModels(report: NarrationReport): string {
  return table(
    ["Model", "Licence", "Files at commit", "Clips", "Speed vs real time", "Load s", "Word error", "Naturalness", "Passed", "News reading"],
    report.models.map(model => {
      const clips = report.clips.filter(clip => clip.model === model.id);
      const commit = clips.find(clip => clip.spoken)?.spoken!.commit;
      const judged = clips.map(clip => clip.assessment).filter(assessment => assessment !== null);
      return [
        model.id, model.license,
        commit ? link(`${model.repo}@${commit.slice(0, 7)}`, `https://huggingface.co/${model.repo}/tree/${commit}`) : "-",
        `${clips.filter(clip => clip.spoken).length}/${clips.length}`,
        `${fixed(median(clips.map(clip => clip.spoken?.metrics.times_faster_than_real_time)), 0)}x`,
        fixed(mean(clips.map(clip => clip.spoken?.metrics.model_load_ms || null).map(ms => (ms == null ? null : ms / 1000)))),
        percent(mean(judged.map(assessment => assessment.word_error_rate))),
        fixed(mean(judged.map(assessment => assessment.naturalness)), 2),
        `${judged.filter(assessment => assessment.verdict === "pass").length}/${judged.length}`,
        passedCases(report.news, model.id),
      ];
    }),
  );
}

function renderClips(report: NarrationReport): string {
  return table(
    ["At", "Section", "Story", "Source", "Model", "Voice", "Seconds", "Speed", "Words/min", "Word error", "Naturalness", "Verdict"],
    report.clips.map(clip => [
      clock(clip.start_s), escapeText(clip.story.section_name), escapeText(clip.story.title),
      link(clip.story.source_name, clip.story.source_url), clip.model, voiceName(clip),
      fixed(clip.spoken?.metrics.signal.duration_s), clip.spoken ? `${fixed(clip.spoken.metrics.times_faster_than_real_time, 0)}x` : "-",
      fixed(clip.spoken?.metrics.words_per_minute, 0), percent(clip.assessment?.word_error_rate),
      fixed(clip.assessment?.naturalness, 2), clip.error ? "failed" : clip.assessment?.verdict ?? "-",
    ]),
  );
}

function renderStory(clips: NarrationReport["clips"]): string {
  const { story, narration } = clips[0]!;
  const heard = clips.map(clip => {
    const judged = clip.assessment;
    const notes = [
      clip.error ? `failed: ${escapeText(clip.error)}` : judged?.verdict ?? "-",
      judged ? `Heard: ${escapeText(judged.transcript)}` : "",
      judged?.misheard_words.length ? `Misheard: ${escapeText(judged.misheard_words.join(", "))}` : "",
      clip.spoken?.metrics.guessed_words.length
        ? `Guessed pronunciations: ${escapeText(clip.spoken.metrics.guessed_words.join(", "))}` : "",
      judged?.reasons.length ? `Review because ${escapeText(judged.reasons.join("; "))}` : "",
    ].filter(Boolean);
    return `- **${clip.model}, ${voiceName(clip)}:** ${notes.join(". ")}`;
  });
  return [
    `<details><summary>${escapeText(story.section_name)}: ${escapeText(story.title)}</summary>`, "",
    `**Source:** ${link(story.source_name, story.source_url)}, digest item ${story.item_id}`, "",
    `**Narration:** ${escapeText(narration)}`, "",
    ...heard, "", "</details>",
  ].join("\n");
}

function renderNews(report: NarrationReport): string {
  const said = (caseId: string, model: string) => {
    const result = report.news.find(entry => entry.case_id === caseId && entry.model === model);
    return !result ? "-" : result.error ? "failed" : result.said ? "yes" : "**no**";
  };
  const misses = report.news.filter(result => !result.said);
  return [
    table(
      ["Case", "Kind", "Text", ...report.models.map(model => model.id)],
      [
        ...report.cases.map(item => [item.id, item.category, escapeText(item.text), ...report.models.map(model => said(item.id, model.id))]),
        ["Total", "", "", ...report.models.map(model => passedCases(report.news, model.id))],
      ],
    ),
    "", "<details><summary>What the missed cases were heard as</summary>", "",
    ...misses.map(result => `- ${result.case_id}, ${result.model}: ${escapeText(result.error ?? result.transcript)}`),
    "", "</details>",
  ].join("\n");
}

function renderHost(host: HostHardwareRow | null): string {
  if (!host) return "Runner fingerprint: not recorded.";
  return [
    `**Runner:** ${escapeText(host.cpu_model ?? "unknown CPU")}`,
    `${host.cpu_logical_processors ?? "?"} vCPU`,
    `${fixed(host.machine_memory_total_mib == null ? null : host.machine_memory_total_mib / 1024)} GiB`,
    escapeText([host.vm_size, host.vm_location].filter(Boolean).join(" ")),
    `fingerprint ${host.fingerprint ?? "-"}`,
  ].filter(Boolean).join(" &middot; ");
}

function renderTasks(tasks: TaskPerformanceRow[]): string {
  return table(["Task", "Outcome", "Seconds", "CPU busy %", "Peak memory MB", "CPU seconds"], tasks.map(task => [
    task.task_name, task.outcome, fixed(task.elapsed_ms == null ? null : task.elapsed_ms / 1000),
    fixed(task.machine_cpu_busy_pct, 0), fixed(task.worker_rss_peak_kib == null ? null : task.worker_rss_peak_kib / 1024, 0),
    fixed(task.worker_cpu_time_ms == null ? null : task.worker_cpu_time_ms / 1000),
  ]));
}

export function renderNarrationReport(report: NarrationReport): string {
  const spoken = report.clips.filter(clip => clip.spoken);
  const audio = spoken.reduce((total, clip) => total + clip.spoken!.metrics.signal.duration_s, 0);
  const stories = new Map<string, NarrationReport["clips"]>();
  for (const clip of report.clips) stories.set(clip.story.item_id, [...(stories.get(clip.story.item_id) ?? []), clip]);
  return [
    `## Digest narration ${report.digest_day}`, "",
    `${spoken.length} of ${report.clips.length} clips, ${clock(audio)} of audio, from ${report.models.length} models at speed ${report.speed}.`,
    report.empty_sections.length ? `No story today for: ${report.empty_sections.map(escapeText).join(", ")}.` : "",
    "", renderHost(report.host), "",
    "### Models", "", renderModels(report), "",
    "Speed is the middle clip's; word error and naturalness are averages.", "",
    "### Stories", "", renderClips(report), "",
    "### Narration and what was heard", "",
    ...[...stories.values()].map(renderStory), "",
    "### News reading", "", renderNews(report), "",
    "### Task performance", "", report.tasks.length ? renderTasks(report.tasks) : "Not recorded.", "",
    "### What the numbers mean", "",
    "- **Word error:** narration words the Whisper recogniser did not hear, compared by sound.",
    "- **Naturalness:** UTMOS's predicted listener score, 1 to 5. A model's estimate, not a listener.",
    "- **Verdict:** `review` when a clip breaks a limit in `config/synthesize-speech/settings.json`.",
    "- **News reading:** whether the recogniser heard the expected reading of a number, currency or name.", "",
  ].join("\n");
}
