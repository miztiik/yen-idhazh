/** Narrate one published day with the chosen models and leave the audio and report in one folder. */
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { serveSpeechApi } from "@idhazh/synthesize-speech/api";
import { loadSpeechConfig } from "@idhazh/synthesize-speech/config";
import { createSpeechClient } from "./call-speech-api";
import { checkNewsReading } from "./check-news-reading";
import { NARRATION_RECEIPTS_VERSION, NarrationReceiptsSchema } from "./declare-narration-receipts";
import { joinClips } from "./join-clips";
import { loadNarrationConfig } from "./load-narration-config";
import { measureNarration } from "./measure-narration";
import { assessClips, narrateStories } from "./narrate-stories";
import type { Clip } from "./narrate-stories";
import { renderNarrationReport } from "./render-narration-report";
import type { NarrationReport } from "./render-narration-report";
import { readDigestDay, selectMedianStories } from "./select-stories";

// Task names admit no dots, and model ids may hold them.
const taskName = (model: string) => `synthesize-${model.replace(/[^a-z0-9-]/g, "-")}`;

async function main(root: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const { values } = parseArgs({
    args, options: { date: { type: "string" }, models: { type: "string" }, out: { type: "string" } },
  });
  const out = values.out ?? "backend/var/narrate-digest/run";
  const directory = resolve(root, out);
  await mkdir(join(directory, "clips"), { recursive: true });
  const { settings, cases, sections } = await loadNarrationConfig(root);
  const { day, items } = await readDigestDay({
    root, digestRoot: settings.digest_root, requested: values.date || undefined, lookbackDays: settings.lookback_days,
  });
  const { stories, emptySections } = selectMedianStories(items, sections);
  if (!stories.length) throw new Error(`The digest of ${day} has no story in any section`);

  const speech = await loadSpeechConfig(root);
  const server = await serveSpeechApi(speech);
  try {
    const client = createSpeechClient(`http://${speech.settings.hostname}:${server.port}`);
    const { models } = await client.models();
    const wanted = (values.models ?? "").split(",").map(id => id.trim()).filter(Boolean);
    const unknown = wanted.filter(id => !models.some(model => model.id === id));
    if (unknown.length) throw new Error(`Unknown models: ${unknown.join(", ")}`);
    const chosen = wanted.length ? models.filter(model => wanted.includes(model.id)) : models;

    const { result, telemetry } = await measureNarration({
      root, directory: join(out, "telemetry"),
      runId: env.GITHUB_RUN_ID ?? "0", attempt: Number(env.GITHUB_RUN_ATTEMPT ?? "1"),
      revision: env.GITHUB_SHA ?? Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root }).stdout.toString().trim(),
      job: env.GITHUB_JOB ?? null,
      work: async measure => {
        const clips: Clip[] = [];
        for (const model of chosen) {
          clips.push(...await measure(taskName(model.id),
            () => narrateStories(client, model, stories, { speed: settings.speed, directory })));
        }
        await measure("assess-speech", () => assessClips(client, clips));
        const news = await measure("check-news-reading", () => checkNewsReading(client, chosen, cases, settings.speed));
        return { clips, news };
      },
    });

    // Story by story, so every model's reading of one story plays back to back.
    const ordered = stories.flatMap(story => result.clips.filter(clip => clip.story.item_id === story.item_id));
    const spoken = ordered.filter(clip => clip.spoken);
    const listening = spoken.length
      ? joinClips(spoken.map(clip => Buffer.from(clip.spoken!.audio.base64, "base64")), settings.clip_gap_s)
      : null;
    const report: NarrationReport = {
      digest_day: day, speed: settings.speed, empty_sections: emptySections, models: chosen,
      clips: ordered.map(clip => ({ ...clip, start_s: listening?.starts[spoken.indexOf(clip)] ?? null })),
      cases, news: result.news, host: telemetry.host, tasks: telemetry.tasks,
    };
    if (listening) await Bun.write(join(directory, "listen.wav"), listening.wav);
    // The audio is already in clips/, so the JSON keeps only where it is.
    await Bun.write(join(directory, "report.json"),
      JSON.stringify(report, (key, value) => (key === "audio" ? undefined : value), 2));
    await Bun.write(join(directory, "summary.md"), renderNarrationReport(report));
    await Bun.write(join(directory, "telemetry", "receipts.json"), JSON.stringify(NarrationReceiptsSchema.parse({
      version: NARRATION_RECEIPTS_VERSION, date: telemetry.date, files: telemetry.files,
    })));

    for (const clip of ordered.filter(entry => entry.error)) {
      writeLogLine(`::warning title=Narration::${clip.model} ${clip.story.section_id}: ${clip.error}`);
    }
    const silent = chosen.filter(model => !spoken.some(clip => clip.model === model.id));
    if (silent.length) {
      writeLogLine(`::error title=Narration::No clip from ${silent.map(model => model.id).join(", ")}`);
      return 1;
    }
    return 0;
  } finally {
    await server.stop();
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.cwd(), Bun.argv.slice(2), process.env);
  // Native inference can leave handles open after its sessions are released.
  process.exit();
}
