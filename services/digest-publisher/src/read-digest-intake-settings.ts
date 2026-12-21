/** Which execution-revision limits bound current and retained digest intake? */
import { z } from "zod";
import { PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";

const PATH = "config/digest-publisher-intake.json";
const Settings = z.strictObject({
  version: z.literal("2026-12-19"),
  work: z.strictObject({
    max_members: z.int().positive(),
    max_file_bytes: z.int().positive(),
    max_total_bytes: z.int().positive(),
  }).refine(value => value.max_file_bytes <= value.max_total_bytes),
  retained: z.strictObject({
    max_response_bytes: z.int().positive(),
    max_archive_bytes: z.int().positive(),
    max_total_archive_bytes: z.int().positive(),
    max_inventory_entries: z.int().positive(),
  }).refine(value => value.max_archive_bytes <= value.max_total_archive_bytes),
}).meta({
  version: "2026-12-19",
  readCompatibility: "Read the current declaration from the trusted execution revision.",
  changelog: [{ version: "2026-12-19", change: "Bound current and retained digest intake." }],
});

export async function readDigestIntakeSettings(input: {
  repository: string;
  revision: string;
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
}) {
  const git = await PublisherBaseGit.fromCheckedOutCommit(
    input.repository, input.revision, input.control, input.limits,
  );
  const entry = await git.entry(PATH);
  if (entry === null) throw new Error("Trusted revision has no digest intake settings");
  return parseDigestIntakeSettings(JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(await git.read(entry)),
  ));
}

export function parseDigestIntakeSettings(value: unknown) {
  const settings = Settings.parse(value);
  const work = {
    maxMembers: settings.work.max_members,
    maxFileBytes: settings.work.max_file_bytes,
    maxTotalBytes: settings.work.max_total_bytes,
  };
  return {
    work,
    retained: {
      maxMembers: work.maxMembers,
      maxFileBytes: work.maxFileBytes,
      maxExpandedBytes: work.maxTotalBytes,
      maxResponseBytes: settings.retained.max_response_bytes,
      maxArchiveBytes: settings.retained.max_archive_bytes,
      maxTotalArchiveBytes: settings.retained.max_total_archive_bytes,
      maxInventoryEntries: settings.retained.max_inventory_entries,
    },
  };
}
