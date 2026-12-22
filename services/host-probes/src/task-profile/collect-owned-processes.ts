/** How does one task keep independent samples for its named process instances? */
import { MAX_TASK_PROCESSES, taskProcessSlotKey } from "@idhazh/common-contracts";
import type { TaskProcessReading } from "@idhazh/common-contracts";
import { processPinKey } from "./owned-process-schema";
import type { LateProcess, OwnedProcessInventory, ProcessRegistration } from "./owned-process-schema";
import { ProcessCollector } from "./process-collector";
import type { CollectorInput } from "./profile-schema";

type Entry = OwnedProcessInventory["processes"][number];

export class OwnedProcessCollectors {
  private readonly entries = new Map<string, { entry: Entry; collector: ProcessCollector }>();
  private readonly pins = new Map<string, string>();
  private readonly shared = new Map<string, ProcessCollector>();
  private incomplete: boolean;

  constructor(
    private readonly input: CollectorInput,
    private readonly inventory: OwnedProcessInventory,
    private readonly scratch: Buffer,
    shared: readonly ProcessCollector[],
  ) {
    this.incomplete = inventory.incomplete === true;
    for (const collector of shared) {
      if (collector.pin.value !== null) this.shared.set(processPinKey(collector.pin.value), collector);
    }
    for (const entry of inventory.processes) this.add(entry);
  }

  private add(entry: Entry): ProcessCollector {
    const slot = taskProcessSlotKey(entry);
    const { pin } = entry;
    const key = pin === null ? null : processPinKey(pin);
    if (key !== null) this.pins.set(key, slot);
    const collector = (key === null ? undefined : this.shared.get(key)) ?? new ProcessCollector(
      this.input, pin === null ? { value: null, reason: "not_configured" } : { value: pin, reason: null },
      pin?.pid ?? null, this.scratch, entry.role === "label-command",
    );
    this.entries.set(slot, { entry, collector });
    return collector;
  }

  register(entry: LateProcess): ProcessRegistration {
    if (!this.inventory.accept_late) return "conflict";
    const slot = taskProcessSlotKey(entry);
    const key = entry.pin === null ? null : processPinKey(entry.pin);
    const existing = this.entries.get(slot);
    if (existing !== undefined || (key !== null && (this.pins.has(key) || this.shared.has(key)))) {
      const current = existing?.entry.pin;
      if (current !== undefined && (current === null ? key === null : processPinKey(current) === key)) return "registered";
      this.incomplete = true;
      return "conflict";
    }
    if (this.entries.size === MAX_TASK_PROCESSES) {
      this.incomplete = true;
      return "overflow";
    }
    this.add(entry).capture();
    return "registered";
  }

  capture(): void {
    for (const { entry, collector } of this.entries.values()) {
      if (entry.pin === null || !this.shared.has(processPinKey(entry.pin))) collector.capture();
    }
  }

  summarize() {
    const process_measurements: TaskProcessReading[] = [];
    for (const { entry: { role, slot, pin }, collector } of this.entries.values()) {
      const summary = collector.summarize();
      if (pin === null || collector.identityReason !== null) this.incomplete = true;
      process_measurements.push({
        role, slot, cpu_time_ms: summary.cpu.value?.cpu_time_ms ?? null,
        rss_peak_sampled_kib: summary.sampled_rss_max_kb,
      });
    }
    process_measurements.sort((a, b) => a.role < b.role ? -1 : a.role > b.role ? 1 : a.slot - b.slot);
    return { process_measurements, process_inventory_coverage: this.incomplete ? "partial" as const : "complete" as const };
  }
}
