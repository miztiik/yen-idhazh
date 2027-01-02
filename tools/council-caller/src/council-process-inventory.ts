/** Which already-owned processes stay alive through Council scoring and export? */
import { join } from "node:path";
import { z } from "zod";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadConfig } from "@idhazh/host-probes/config";
import { OwnedProcessSchema } from "@idhazh/host-probes/profile";
import type { OwnedProcess } from "@idhazh/host-probes/profile";
import { captureProcessPin } from "@idhazh/host-probes/process-identity";
import { OwnedProcessInventorySchema } from "@idhazh/host-probes/profile-commands";
import type { CouncilWorker } from "./judges/register-council-judges";

const MachinePins = z.strictObject({
  machine_api: OwnedProcessSchema.nullable(),
  command_supervisor: OwnedProcessSchema.nullable(),
});

export async function councilProcessPins(root: string, env: NodeJS.ProcessEnv) {
  if (env.IDHAZH_MACHINE_API_ORIGIN === undefined) return undefined;
  const pins = (() => {
    try { return MachinePins.parse(JSON.parse(env.IDHAZH_MACHINE_PROCESS_PINS ?? "null")); }
    catch {
      writeLogLine("::warning title=Council judge telemetry::Missing owned machine process pins");
      return { machine_api: null, command_supervisor: null };
    }
  })();
  try {
    const config = await loadConfig(join(root, "config", "host-probes.json"));
    return { ...pins, capture: (pid: number) => captureProcessPin(pid, config.max_proc_bytes) };
  } catch {
    writeLogLine("::warning title=Council judge telemetry::Cannot pin Council-owned processes");
    return { ...pins, capture: (_pid: number): OwnedProcess | null => null };
  }
}

export function councilJudgeInventory(
  pins: NonNullable<Awaited<ReturnType<typeof councilProcessPins>>>,
  role: CouncilWorker, pid: number, modelPin: OwnedProcess | undefined,
) {
  const target = pins.capture(pid);
  const processes = [
    { role, slot: 0, pin: target },
    ...(pid === process.pid ? [] : [{ role: "council-launcher", slot: 0, pin: pins.capture(process.pid) }]),
    { role: "machine-api", slot: 0, pin: pins.machine_api },
    { role: "command-supervisor", slot: 0, pin: pins.command_supervisor },
    ...(modelPin === undefined ? [] : [{ role: "model-server", slot: 0, pin: modelPin }]),
  ];
  const seen = new Set<string>();
  const inventory = OwnedProcessInventorySchema.parse({ processes: processes.filter(({ pin }) => {
    if (pin === null) return true;
    const key = `${pin.pid}:${pin.start_ticks}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }) });
  return { target, inventory };
}
