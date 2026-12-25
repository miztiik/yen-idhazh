/** How does one run build, compare and push the live snapshot, and name what it delivered? */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import { LiveIndexSchema } from "@idhazh/common-contracts";
import type { LiveIndex } from "@idhazh/common-contracts";
import { SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { buildLiveSnapshot, LIVE_INDEX_PATH, SELF_TELEMETRY_LEDGER, serializeLiveIndex } from "./build-live-snapshot";
import type { LiveSnapshot, SkippedInput } from "./build-live-snapshot";
import { compareLiveSnapshot } from "./compare-live-snapshot";
import type { LiveComparison } from "./compare-live-snapshot";
import type { LiveSnapshotReport, PublishLiveSnapshotRequestSchema } from "./declare-live-contracts";
import { deliveryKey, sourceNames } from "./name-delivery-key";
import { fetchLiveTip, pushLiveSnapshot, readRemoteTip, validateLiveBranch } from "./push-live-snapshot";
import { readObjects } from "./read-git-objects";
import { readLiveSettings } from "./read-live-settings";
import { gitText } from "./run-git";
import type { GitRun } from "./run-git";
import { selectLiveInputs } from "./select-live-inputs";
import type { LiveInputs } from "./select-live-inputs";

type Request = z.output<typeof PublishLiveSnapshotRequestSchema>;
export type LiveOutcome = Readonly<{ snapshot: LiveSnapshotReport; key: string | null }>;

/** The index the push publishes: a kept day names the file the branch already holds. */
function indexWithKeptFiles(built: LiveSnapshot, kept: LiveComparison["kept"]): LiveIndex {
  const byDay = new Map(built.files.flatMap(file => {
    const held = kept.get(file.path);
    return held === undefined ? [] : [[`${file.ledger}/${file.covers}`, held] as const];
  }));
  const ledgers = Object.entries(built.index.ledgers).map(([name, record]) => [name, {
    ...record,
    days: record.days.map(day => {
      const held = byDay.get(`${name}/${day.covers}`);
      return held === undefined ? day : { ...day, bytes: held.bytes, file_sha256: held.file_sha256 };
    }),
  }]);
  return LiveIndexSchema.parse({ ...built.index, ledgers: Object.fromEntries(ledgers) });
}

/**
 * The final pass certifies the tree it pushed only for inputs it really read. The record was landed on `base`, which
 * may be newer than this checkout; the key stands for the record commit only while the sources did not move.
 */
async function certify(
  git: GitRun, inputs: LiveInputs, tip: string, head: string, record: NonNullable<Request["record_commit"]>,
): Promise<string | null> {
  const sources = sourceNames(inputs);
  if (head !== record.base) {
    const [here, there] = await Promise.all([readObjects(git, head, sources), readObjects(git, record.base, sources)]);
    if (here.some((object, at) => object !== there[at])) return null;
  }
  return deliveryKey(inputs, tip, sources, await readObjects(git, record.commit, sources));
}

export async function publishLiveSnapshot(
  target: Readonly<{ root: string; git: GitRun }>, request: Request,
  run: Readonly<{ now: Date; report: (skipped: SkippedInput) => void }>,
): Promise<LiveOutcome> {
  const started = performance.now();
  const { root, git } = target;
  const settings = await readLiveSettings(root);
  await validateLiveBranch(git, settings.branch);
  const today = request.today ?? run.now.toISOString().slice(0, 10);
  const inputs = await selectLiveInputs(root, settings, today);
  const head = (await gitText(git, ["rev-parse", "--verify", "HEAD"])).trim();
  const workspace = await mkdtemp(join(tmpdir(), "live-telemetry-"));
  try {
    const built = await buildLiveSnapshot({
      root, workspace, git, settings, inputs, checkoutSha: head, generatedAt: run.now,
      extraFile: request.record_file, report: run.report,
    });
    const content = built.files.filter(file => file.ledger !== SELF_TELEMETRY_LEDGER);
    const counts = {
      branch: settings.branch, today, max_tail_days: settings.maxTailDays,
      ledger_count: Object.keys(built.index.ledgers).length, file_count: built.files.length,
      consented_ledger_count: built.consentedLedgerCount,
      ledgers_packed: Object.keys(built.index.ledgers).filter(name => name !== SELF_TELEMETRY_LEDGER).length,
      files_packed: content.length,
      rows_packed: content.reduce((total, file) => total + file.rows, 0),
      bytes_packed: content.reduce((total, file) => total + file.bytes, 0),
      set_aside_count: built.setAsideCount, failed_ledger_count: built.failedLedgerCount,
    };
    const previousTip = await readRemoteTip(git, settings.branch);
    if (previousTip !== null) await fetchLiveTip(git, settings.branch);
    const comparison = await compareLiveSnapshot(git, previousTip, built);

    let status: LiveSnapshotReport["status"] = previousTip !== null && comparison.unchanged ? "unchanged" : "dry-run";
    let pushed: { tree: string; commit: string } | null = null;
    if (status === "dry-run" && !request.dry_run) {
      const committer = SafePersistDataCommitterSchema.parse(await Bun.file(join(root, "config", "data-delivery.json")).json());
      await writeFile(built.indexSource, serializeLiveIndex(indexWithKeptFiles(built, comparison.kept)), "utf8");
      pushed = await pushLiveSnapshot(git, {
        branch: settings.branch, previousTip, committer, instant: run.now, indexFile: join(workspace, "push.index"),
        entries: [
          { path: LIVE_INDEX_PATH, source: built.indexSource },
          ...built.files.map(file => {
            const kept = comparison.kept.get(file.path);
            return kept === undefined ? file : { path: file.path, object: kept.object };
          }),
        ],
        message: `live-telemetry: snapshot ${today} (${counts.ledger_count} ledgers, ${counts.file_count} files)`,
      });
      status = "pushed";
    }
    const snapshot: LiveSnapshotReport = {
      ...counts, status, previous_tip: previousTip, commit_sha: pushed?.commit ?? null, tree_sha: pushed?.tree ?? null,
      ledgers_changed: status === "unchanged" ? 0 : comparison.ledgersChanged,
      duration_ms: Math.max(0, Math.round(performance.now() - started)),
    };
    const tip = pushed?.commit ?? previousTip;
    const key = request.record_commit !== null && built.complete && tip !== null && status !== "dry-run"
      ? await certify(git, inputs, tip, head, request.record_commit)
      : null;
    return { snapshot, key };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
