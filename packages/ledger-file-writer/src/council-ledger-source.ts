/** Exposes only exact files and one raw day's members to the bounded Council reader. */
import { readFile, readdir } from "node:fs/promises";
import { isMissingLedgerPath, regularLedgerPath } from "./regular-ledger-path";

export class CouncilLedgerSourceMissing extends Error {}
export class CouncilLedgerSourceCorrupt extends Error {}
/** A ledger's own bytes were read intact and fail what its registration says they must be. */
export class CouncilLedgerEvidenceRefused extends CouncilLedgerSourceCorrupt {
  constructor(readonly ledger: string, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

export type CouncilLedgerSource = {
  pinned: boolean;
  read: (path: string) => Promise<Uint8Array | undefined>;
  members: (day: string) => Promise<readonly string[]>;
};

export function localCouncilLedgerSource(root: string): CouncilLedgerSource {
  async function optionalPath(path: string, kind: "file" | "directory") {
    try {
      return await regularLedgerPath(root, path, kind, () => new Error("Council ledger path is not regular beneath its trusted root"));
    } catch (error) {
      if (!isMissingLedgerPath(error)) throw error;
      return undefined;
    }
  }
  return {
    pinned: false,
    async read(path) {
      const local = await optionalPath(path, "file");
      return local === undefined ? undefined : readFile(local);
    },
    async members(day) {
      const local = await optionalPath(day, "directory");
      return local === undefined ? [] : readdir(local);
    },
  };
}
