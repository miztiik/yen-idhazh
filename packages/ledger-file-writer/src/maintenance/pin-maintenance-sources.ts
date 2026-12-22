/** Does every file a period was built from still hold the bytes it held when it was first read? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { MaintenanceRefusal } from "../maintenance-refusal";
import { isMissingLedgerPath, regularLedgerPath } from "../regular-ledger-path";
import type { MaintainedSource } from "./period-maintenance-result";

export const sha256Of = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/**
 * Each source keeps the size and digest of the first read for the whole period, so a file that is replaced between two
 * reads, or after the write, is a refusal and never a mixture of two versions. The target is guarded too: a file may sit
 * at the target only when the caller named it, to say the period starts from it, or asked for it to be compared.
 */
export class SourcePins {
  private readonly pins = new Map<string, MaintainedSource>();

  constructor(
    private readonly root: string,
    private readonly targetPath: string,
    /** True when the caller named a file at the target. */
    private targetNamed: boolean,
  ) {}

  /** Counts a standing file at the target as named, for a caller that compares it; false when none stands. */
  async nameStandingTarget(): Promise<boolean> {
    if (!await this.targetExists()) return false;
    this.targetNamed = true;
    return true;
  }

  get(path: string): MaintainedSource | undefined {
    return this.pins.get(path);
  }

  /** Records a source's identity the first time it is read; every later read must match it. */
  record(pin: MaintainedSource): void {
    const held = this.pins.get(pin.path);
    if (held === undefined) {
      this.pins.set(pin.path, pin);
    } else if (held.bytes !== pin.bytes || held.file_sha256 !== pin.file_sha256) {
      throw new MaintenanceRefusal(pin.path === this.targetPath ? "target-conflict" : "changed-member", pin.path);
    }
  }

  /** Every pinned source, in the order it was first recorded. */
  all(): MaintainedSource[] {
    return [...this.pins.values()];
  }

  /** Refuses a file at the target that nobody named, before anything heavy is read. */
  async refuseUnnamedTarget(): Promise<void> {
    if (!this.targetNamed && await this.targetExists()) throw new MaintenanceRefusal("target-conflict", this.targetPath);
  }

  /** Reads every recorded file again and checks the target guard; the caller deletes nothing before this passes. */
  async verifyAll(): Promise<void> {
    for (const pin of this.pins.values()) {
      const file = await regularLedgerPath(this.root, pin.path, "file",
        () => new MaintenanceRefusal("malformed-member", pin.path)).catch(error => {
        if (isMissingLedgerPath(error)) throw new MaintenanceRefusal("missing-local-member", pin.path);
        throw error;
      });
      const bytes = await readFile(file).catch(error => {
        if (isMissingLedgerPath(error)) throw new MaintenanceRefusal("missing-local-member", pin.path);
        throw error;
      });
      if (bytes.byteLength !== pin.bytes || sha256Of(bytes) !== pin.file_sha256) {
        throw new MaintenanceRefusal(pin.path === this.targetPath ? "target-conflict" : "changed-member", pin.path);
      }
    }
    await this.refuseUnnamedTarget();
  }

  private async targetExists(): Promise<boolean> {
    try {
      await regularLedgerPath(this.root, this.targetPath, "file",
        () => new MaintenanceRefusal("target-conflict", this.targetPath));
      return true;
    } catch (error) {
      if (isMissingLedgerPath(error)) return false;
      throw error;
    }
  }
}
