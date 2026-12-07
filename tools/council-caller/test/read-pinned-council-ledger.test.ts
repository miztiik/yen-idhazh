/** Read only committed Council source objects in the requested UTC window. */
import { expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CouncilLedgerSourceCorrupt, CouncilLedgerSourceMissing } from "@idhazh/ledger-file-writer";
import { openPinnedCouncilLedger } from "../src/read-pinned-council-ledger";
import { command, DAY, git, oracleArchive, prepareOracle } from "./prepare-council-oracle";

test("a pinned source separates quiet days, unavailable promised blobs, and corrupt bytes", async () => {
  const directory = await oracleArchive();
  try {
    const oracle = await prepareOracle({ ...directory, mode: "active" });
    const { root, origin } = oracle;
    const foreign = "state/raw/outside-council/untouched.json";
    const badDay = "2026-12-04";
    const corrupt = `state/raw/model-guardrails/canary-runs/${badDay.replaceAll("-", "/")}/01234567-89ab-8def-8123-456789abcdef.parquet`;
    for (const path of [foreign, corrupt]) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), `not a ledger file: ${path}`);
    }
    git(root, "add", "--", foreign, corrupt);
    git(root, "commit", "-qm", "Seed a named corrupt day and unrelated promised data");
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
    await expect(read("canary-runs", [badDay])).rejects.toBeInstanceOf(CouncilLedgerSourceCorrupt);
    unopened();
  } finally {
    await rm(directory.scratch, { recursive: true });
  }
}, 120_000);
