/** Is a day file no index names adopted from its footer, and another day's file left for a person? */
import { afterAll, describe, expect, test } from "bun:test";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { LEDGER_DECLARATIONS } from "@idhazh/ledger-file-writer";
import { adoptPackedFile } from "../src/adopt-packed-file";
import { ManualActionError } from "../src/declare-task-errors";
import { FileListing } from "../src/list-task-files";
import { compactPathOf } from "../src/name-ledger-folders";
import { dayFilePathsOf } from "../src/name-period-paths";
import type { LedgerDoor } from "../src/read-ledger-door";
import { makeCheckout, removeCheckouts } from "./make-checkout";
import { buildRecordRow, packRecord } from "./write-gardener-record";

afterAll(removeCheckouts);

const FOLDERS = { name: "gardener", grain: "raw-and-compact", prefix: ["gardener"] } as const;
const DOOR: LedgerDoor = {
  registryEntry: { name: "gardener", family: "gardener", grain: "raw-and-compact", lifecycle_status: "active", prefix: ["gardener"] },
  ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
};
const DECLARATION = LEDGER_DECLARATIONS.gardener;
if (DECLARATION.storage !== "door") throw new Error("the gardener record is filed through the door");

// Two rows packed into the day of 2026-09-20, and the same file copied to the path of 2026-09-21.
async function packedCheckout() {
  const root = await makeCheckout();
  const packed = await packRecord(root, { period: "daily", covers: "2026-09-20", rows: [buildRecordRow("2026-09-20"), buildRecordRow("2026-09-20", {}, 2)] });
  const misplaced = join(root, ...compactPathOf(FOLDERS, "daily", "2026-09-21").split("/"));
  await mkdir(dirname(misplaced), { recursive: true });
  await copyFile(join(root, ...packed.split("/")), misplaced);
  const listing = await FileListing.fromDisk(root, ["state/compact/gardener"], { paths: dayFilePathsOf(FOLDERS, ["2026-09-20", "2026-09-21", "2026-09-22"]) });
  const adopt = (covers: string) => adoptPackedFile({ repoRoot: root, listing, folders: FOLDERS, door: DOOR, declaration: DECLARATION, period: "daily", covers });
  return { root, packed, adopt };
}

describe("a day file no index names", () => {
  test("is adopted with the rows its footer counts and the digest of its bytes", async () => {
    const { root, packed, adopt } = await packedCheckout();
    const bytes = await readFile(join(root, ...packed.split("/")));

    const adopted = await adopt("2026-09-20");

    expect(adopted).toEqual({
      path: packed,
      entry: {
        covers: "2026-09-20", rows: 2, bytes: bytes.byteLength, file_sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
        state: "packed", lost_days: [], set_aside: 0,
      },
    });
    expect(await adopt("2026-09-22")).toBeNull();
  });

  test("that says it packs another day is refused for a person to look at", async () => {
    const { adopt } = await packedCheckout();

    await expect(adopt("2026-09-21")).rejects.toBeInstanceOf(ManualActionError);
  });
});
