/** Read only committed Council source objects in the requested UTC window. */
import { expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CouncilLedgerEvidenceRefused, CouncilLedgerSourceCorrupt, CouncilLedgerSourceMissing } from "@idhazh/ledger-file-writer";
import { openPinnedCouncilLedger } from "../src/read-pinned-council-ledger";
import { command, DAY, git, oracleArchive, prepareOracle } from "./prepare-council-oracle";

test("a pinned source separates quiet days, unavailable promised blobs, and corrupt bytes", async () => {
  const directory = await oracleArchive();
  try {
    const oracle = await prepareOracle({ ...directory, mode: "active" });
    const { root, origin } = oracle;
    const foreign = "state/raw/outside-council/untouched.json";
    const badDay = "2026-12-04";
    const canaryDay = (date: string, name: string) => `state/raw/model-guardrails/canary-runs/${date.replaceAll("-", "/")}/${name}`;
    const corrupt = canaryDay(badDay, "01234567-89ab-8def-8123-456789abcdef.parquet");
    const strayDay = "2026-12-08", nestedDay = "2026-12-07", linkedDay = "2026-12-06";
    const stray = canaryDay(strayDay, "stray.txt");
    const nested = canaryDay(nestedDay, "nested/01234567-89ab-8def-8123-456789abcdef.parquet");
    const linked = canaryDay(linkedDay, "escape");
    for (const path of [foreign, corrupt, stray, nested]) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), `not a ledger file: ${path}`);
    }
    // A link cannot be created portably in a working tree, so the commit is told about one directly.
    await writeFile(join(root, "link-target.txt"), "../elsewhere");
    git(root, "update-index", "--add", "--cacheinfo", `120000,${git(root, "hash-object", "-w", "link-target.txt")},${linked}`);
    await rm(join(root, "link-target.txt"));
    git(root, "add", "--", foreign, corrupt, stray, nested);
    git(root, "commit", "-qm", "Seed named corrupt days and unrelated promised data");
    git(root, "push", "origin", "main");
    git(root, "--git-dir", origin, "config", "uploadpack.allowFilter", "true");
    git(root, "--git-dir", origin, "config", "uploadpack.allowAnySHA1InWant", "true");
    const sparse = join(directory.scratch, "sparse-ledger");
    git(root, "clone", "--depth=1", "--filter=blob:none", "--no-checkout", pathToFileURL(origin).href, sparse);
    git(sparse, "sparse-checkout", "set", "--sparse-index", "config");
    git(sparse, "checkout", "main");
    const commit = git(sparse, "rev-parse", "HEAD");
    const env = { ...oracle.workerEnv(), GIT_NO_LAZY_FETCH: "1" };
    const unopened = () => expect(() => command(sparse, env,
      ["git", "cat-file", "-t", `${commit}:${foreign}`])).toThrow();
    const open = () => openPinnedCouncilLedger({
      root: sparse, configRoot: join(root, "config"), commit, signal: new AbortController().signal,
    });
    unopened();
    git(sparse, "remote", "set-url", "origin", join(directory.scratch, "unavailable.git"));
    const unavailable = await open();
    await expect(unavailable("canary-runs", [DAY])).rejects.toBeInstanceOf(CouncilLedgerSourceMissing);
    git(sparse, "remote", "set-url", "origin", pathToFileURL(origin).href);
    const read = await open();
    expect(await read("canary-runs", ["2026-12-03"])).toEqual({ complete: true, rows: [] });
    const input = await read("canary-runs", [DAY]);
    expect(input.complete).toBe(true);
    expect(input.rows.map(value => value.row.canary_id)).toEqual(oracle.rows.map(value => value.canary_id));
    unopened();
    // Bytes that fail their ledger's checks are that ledger's evidence; a tree that holds anything but plain files is the tree's fault.
    await expect(read("canary-runs", [badDay])).rejects.toMatchObject({ ledger: "canary-runs" });
    await expect(read("canary-runs", [badDay])).rejects.toBeInstanceOf(CouncilLedgerEvidenceRefused);
    await expect(read("canary-runs", [strayDay])).rejects.toBeInstanceOf(CouncilLedgerEvidenceRefused);
    for (const date of [linkedDay, nestedDay]) {
      const refused = await read("canary-runs", [date]).then(() => undefined, (cause: unknown) => cause);
      expect(refused).toBeInstanceOf(CouncilLedgerSourceCorrupt);
      expect(refused).not.toBeInstanceOf(CouncilLedgerEvidenceRefused);
    }
    unopened();
  } finally {
    await rm(directory.scratch, { recursive: true });
  }
}, 120_000);
