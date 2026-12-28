/** Which processor, cores, memory and system is this report being written on? */
import { cpus, release, totalmem, type } from "node:os";

export type MachineFacts = { cpu: string; cores: number; memory_gb: number; system: string };

export function readMachineFacts(): MachineFacts {
  const processors = cpus();
  return {
    cpu: processors[0]?.model.trim() ?? "unknown",
    cores: processors.length,
    memory_gb: totalmem() / 1024 ** 3,
    system: `${type()} ${release()}`,
  };
}
