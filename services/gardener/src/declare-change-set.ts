/** Which files will a compaction pass write and delete, which did it read and what did it recover, before anything changes? */
import type { Recovery } from "@idhazh/common-contracts";

// Every path here is relative to the repository and POSIX.

// What a write places: a file already staged on this disk, renamed into place, or bytes held in memory.
export type FileContent = Readonly<{ staged: string }> | Readonly<{ bytes: Uint8Array }>;
export type PlannedWrite = Readonly<{ path: string; content: FileContent }>;
// `weight` is what the delete frees, read off the listing; a file moved aside frees none.
export type PlannedDelete = Readonly<{ path: string; weight: number }>;

export type ChangeSavepoint = Readonly<{ writes: number; deletes: number; setAside: number; looked: number; recovered: number }>;

/** The changes a pass decided, in order. A path is never both written and deleted. */
export class ChangeSet {
  private readonly writeList: PlannedWrite[] = [];
  private readonly deleteList: PlannedDelete[] = [];
  private readonly setAsideList: string[] = [];
  private readonly lookedList: string[] = [];
  private readonly recoveredList: Recovery[] = [];

  write(path: string, content: FileContent): void {
    if (this.deleteList.some(change => change.path === path)) {
      throw new Error(`${path} was deleted earlier in this pass and may not be written`);
    }
    this.writeList.push({ path, content });
  }

  // A deleted file counts as looked at, so the record never says a pass took more than it saw.
  delete(path: string, weight: number): void {
    if (this.writeList.some(change => change.path === path)) {
      throw new Error(`${path} was written earlier in this pass and may not be deleted`);
    }
    this.deleteList.push({ path, weight });
    this.lookedList.push(path);
  }

  /** Files the pass read or weighed. */
  look(paths: Iterable<string>): void {
    for (const path of paths) this.lookedList.push(path);
  }

  /** A file moved to the set-aside folder, by the path it had. */
  setAside(path: string): void {
    this.setAsideList.push(path);
  }

  note(recovery: Recovery): void {
    this.recoveredList.push(recovery);
  }

  savepoint(): ChangeSavepoint {
    return {
      writes: this.writeList.length, deletes: this.deleteList.length, setAside: this.setAsideList.length,
      looked: this.lookedList.length, recovered: this.recoveredList.length,
    };
  }

  /** Forget every decision made after `savepoint`, so a period that could not be finished leaves no trace. */
  rollback(savepoint: ChangeSavepoint): void {
    this.writeList.length = savepoint.writes;
    this.deleteList.length = savepoint.deletes;
    this.setAsideList.length = savepoint.setAside;
    this.lookedList.length = savepoint.looked;
    this.recoveredList.length = savepoint.recovered;
  }

  get writes(): readonly PlannedWrite[] {
    return this.writeList;
  }

  get deletes(): readonly PlannedDelete[] {
    return this.deleteList;
  }

  get setAsidePaths(): readonly string[] {
    return this.setAsideList;
  }

  /** Every file looked at, repeats included; a count takes each once. */
  get looked(): readonly string[] {
    return this.lookedList;
  }

  get recovered(): readonly Recovery[] {
    return this.recoveredList;
  }
}
