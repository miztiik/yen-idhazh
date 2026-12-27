/** How much swap did the machine have left when one item's pinned worker finished it? */
import { KIB_BYTES, parseItemMemory } from "../probe/memory-probe";
import { readProcFile } from "../probe/proc-reader";
import { ITEM_WINDOW_VERSION } from "./item-window-schema";
import { ProcessPinError, readPinnedProcess } from "./process-stat";
import { ItemWindowProfileSchema } from "./profile-schema";
import type { CollectorInput, ItemWindowProfile, OwnedProcess, TaskEndReason, TaskOutcome, TaskUnavailableReason } from "./profile-schema";

function bytes(kib: number | null): number | null {
  return kib !== null && Number.isSafeInteger(kib * KIB_BYTES) ? kib * KIB_BYTES : null;
}

export class ItemWindowCollector {
  private readonly scratch: Buffer;
  readonly target: OwnedProcess;
  private ownerFailure: TaskEndReason | null = null;
  private closed: ItemWindowProfile | undefined;

  constructor(private readonly input: CollectorInput) {
    if (input.target === null) throw new Error("Item collection requires a pinned worker");
    this.target = input.target;
    this.scratch = Buffer.alloc(input.max_proc_bytes + 1);
    const reason = this.checkOwner();
    if (reason !== null) throw new ProcessPinError(reason);
  }

  get ownerEndReason(): TaskEndReason | null { return this.ownerFailure; }

  private checkOwner(): TaskUnavailableReason | null {
    const { context, max_proc_bytes } = this.input;
    const { reason } = readPinnedProcess(this.target, max_proc_bytes, context, this.scratch);
    if (reason === "pid_reused") this.ownerFailure = "pid_reused";
    if (reason === "process_exited") this.ownerFailure ??= "owner_exited";
    return reason;
  }

  poll(): void {
    if (this.closed === undefined) this.checkOwner();
  }

  close(outcome: TaskOutcome, reason: TaskEndReason): ItemWindowProfile {
    if (this.closed !== undefined) return this.closed;
    this.checkOwner();
    const { config, context, max_proc_bytes } = this.input;
    const memory = parseItemMemory(config.machine_memory_enabled
      ? readProcFile("meminfo", max_proc_bytes, context, this.scratch).value ?? "" : "");
    const end_reason = this.ownerFailure ?? reason;
    this.closed = ItemWindowProfileSchema.parse({
      ...this.input.operation, version: ITEM_WINDOW_VERSION, identity: this.input.identity, end_reason,
      outcome: end_reason === "task_settled" || end_reason === "explicit_stop" ? outcome : "cancelled",
      cells: { os_swap_free_bytes: bytes(memory.swap_free), os_swap_total_bytes: bytes(memory.swap_total) },
    });
    return this.closed;
  }
}
