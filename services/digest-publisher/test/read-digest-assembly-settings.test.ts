/** Does assembly use its execution revision's named configuration? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readDigestAssemblySettings } from "../src/read-digest-assembly-settings";

test("reads committed assembly controls and rejects invalid thresholds", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-settings-"));
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  try {
    git("init", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.test");
    await mkdir(join(root, "config"));
    const names = ["idhazh.json", "sources.json", "taxonomy.json"] as const;
    for (const name of names) {
      await writeFile(join(root, "config", name), await readFile(resolve(import.meta.dir, "../../../config", name)));
    }
    git("add", "config");
    git("commit", "-m", "Record assembly configuration");
    const revision = git("rev-parse", "HEAD");
    const config = JSON.parse(await readFile(join(root, "config", "idhazh.json"), "utf8"));
    const sources = JSON.parse(await readFile(join(root, "config", "sources.json"), "utf8"));
    const taxonomy = JSON.parse(await readFile(join(root, "config", "taxonomy.json"), "utf8"));
    const input = {
      repository: root, revision, control: { deadline: performance.now() + 180_000 },
      limits: { maxFiles: 10, maxFileBytes: 2_000_000, maxTotalBytes: 5_000_000 },
    };
    await writeFile(join(root, "config", "idhazh.json"), "{}");
    const settings = await readDigestAssemblySettings(input);
    expect(settings.bandThresholds).toEqual({
      band_high_min: config.evaluation.band_high_min,
      band_medium_min: config.evaluation.band_medium_min,
    });
    expect(settings.sourceNames[sources.retired[0].id]).toBe(sources.retired[0].title);
    expect(settings.verticalNames[taxonomy.sections[0].id]).toBe(taxonomy.sections[0].display_name);
    expect(settings.deskBounds[taxonomy.sections[0].id]).toEqual({
      floor: taxonomy.sections[0].floor, ceiling: taxonomy.sections[0].ceiling,
    });
    // What an older revision that names none of these knobs is read as.
    const defaults = {
      placement: { head_items: 20, head_no_repeat: 10, max_desk_in_head: 5 },
      evaluation: { band_high_min: 0.8, band_medium_min: 0.5 },
      image_months: -1, floor: 0, ceiling: 1,
    };
    const defaultConfig = { ...config, placement: {}, evaluation: {}, retention: {} };
    const defaultTaxonomy = structuredClone(taxonomy);
    delete defaultTaxonomy.sections[0].floor;
    delete defaultTaxonomy.sections[0].ceiling;
    await writeFile(join(root, "config", "idhazh.json"), JSON.stringify(defaultConfig));
    await writeFile(join(root, "config", "taxonomy.json"), JSON.stringify(defaultTaxonomy));
    git("add", "config/idhazh.json", "config/taxonomy.json");
    git("commit", "-m", "Use default assembly settings");
    const projectedDefaults = await readDigestAssemblySettings({ ...input, revision: git("rev-parse", "HEAD") });
    expect(projectedDefaults.legacyPlacement).toEqual(defaults.placement);
    expect(projectedDefaults.bandThresholds).toEqual(defaults.evaluation);
    expect(projectedDefaults.retentionWindowMonths).toBe(defaults.image_months);
    expect(projectedDefaults.deskBounds[taxonomy.sections[0].id]).toEqual({
      floor: defaults.floor, ceiling: defaults.ceiling,
    });
    config.evaluation.band_medium_min = config.evaluation.band_high_min;
    await writeFile(join(root, "config", "idhazh.json"), JSON.stringify(config));
    git("add", "config/idhazh.json");
    git("commit", "-m", "Invalid confidence thresholds");
    await expect(readDigestAssemblySettings({ ...input, revision: git("rev-parse", "HEAD") }))
      .rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
