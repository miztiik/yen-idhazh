/** Do current and retained intake use bounded settings from the execution revision? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readDigestIntakeSettings } from "../src/read-digest-intake-settings";

test("reads committed limits, shares Work bounds, and refuses invalid budgets", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-intake-settings-"));
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  try {
    git("init", "-b", "main");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.test");
    await mkdir(join(root, "config"));
    const path = join(root, "config", "digest-publisher-intake.json");
    const config = JSON.parse(await readFile(resolve(import.meta.dir, "../../../config/digest-publisher-intake.json"), "utf8"));
    await writeFile(path, JSON.stringify(config));
    git("add", "config/digest-publisher-intake.json");
    git("commit", "-m", "Record digest intake settings");
    const input = {
      repository: root, revision: git("rev-parse", "HEAD"),
      control: { deadline: performance.now() + 180_000 },
      limits: { maxFiles: 10, maxFileBytes: 16_384, maxTotalBytes: 32_768 },
    };
    await writeFile(path, "{}");
    const settings = await readDigestIntakeSettings(input);
    expect(settings.work.maxMembers).toBe(config.work.max_members);
    expect(settings.retained.maxMembers).toBe(settings.work.maxMembers);
    expect(settings.retained.maxFileBytes).toBe(settings.work.maxFileBytes);
    expect(settings.retained.maxExpandedBytes).toBe(settings.work.maxTotalBytes);
    expect(settings.retained.maxTotalArchiveBytes).toBe(config.retained.max_total_archive_bytes);
    config.retained.max_archive_bytes = config.retained.max_total_archive_bytes + 1;
    await writeFile(path, JSON.stringify(config));
    git("add", "config/digest-publisher-intake.json");
    git("commit", "-m", "Set an invalid archive budget");
    await expect(readDigestIntakeSettings({ ...input, revision: git("rev-parse", "HEAD") })).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
