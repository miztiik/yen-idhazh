/** Observe launch-owned model and spaCy processes without guessing a PID. */
import { open, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { MAX_TASK_PROCESSES, TaskProcessSlotSchema, taskProcessSlotKey } from "@idhazh/common-contracts";
import { verifyProcessPin } from "@idhazh/host-probes/process-identity";
import { OwnedProcessInventorySchema } from "@idhazh/host-probes/profile-commands";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { readModelServerPin } from "../../host-probes/src/diagnostics/shard-memory-cli";

type Inventory = z.infer<typeof OwnedProcessInventorySchema>;
const TextProcessSchema = TaskProcessSlotSchema.extend({
  role: z.enum(["text-analysis-api", "text-analysis-resource-tracker", "text-analysis-worker"]),
  pin: z.strictObject({ pid: z.int().positive(), start_ticks: z.string().regex(/^(0|[1-9]\d{0,19})$/u) }).nullable(),
});
// The existing spaCy launcher bounds its private journal to 256 bytes per process.
const TEXT_JOURNAL_BYTES = MAX_TASK_PROCESSES * 256;

async function readTextProcesses(directory: string) {
  const path = await regularLedgerPath(directory, "pins.jsonl", "file",
    () => new Error("Text analysis launch journal is not a private file"));
  const file = await open(path, "r");
  try {
    const bytes = Buffer.alloc(TEXT_JOURNAL_BYTES + 1);
    const { bytesRead } = await file.read(bytes);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, bytesRead));
    if (bytesRead > TEXT_JOURNAL_BYTES || !text.endsWith("\n")) {
      throw new Error("Text analysis launch journal is incomplete");
    }
    return TextProcessSchema.array().max(MAX_TASK_PROCESSES).parse(
      text.slice(0, -1).split("\n").map(line => JSON.parse(line) as unknown),
    );
  } finally { await file.close(); }
}

export type ObserveWorkTextProcesses = {
  open: (handle: string) => Promise<void>;
  close: () => Promise<Set<string>>;
};

export async function readWorkProcesses(input: {
  root: string; origin: string; env: NodeJS.ProcessEnv; maxProcBytes: number;
  required: Inventory["processes"]; warn: (stage: string) => void;
}) {
  let incomplete = input.required.some(row => row.pin === null);
  const entries = [...input.required];
  function include(entry: Inventory["processes"][number]) {
    if (entries.length >= MAX_TASK_PROCESSES || entries.some(row => taskProcessSlotKey(row) === taskProcessSlotKey(entry))) {
      incomplete = true;
      return;
    }
    let pin = entry.pin;
    if (pin !== null) {
      try {
        verifyProcessPin(pin, input.maxProcBytes, {});
        if (entries.some(row => row.pin?.pid === pin?.pid && row.pin?.start_ticks === pin?.start_ticks)) {
          throw new Error("Duplicate process pin");
        }
      } catch { pin = null; }
    }
    if (pin === null) incomplete = true;
    entries.push({ ...entry, pin });
  }
  try {
    const { pid, start_ticks } = readModelServerPin(input.root, input.maxProcBytes);
    include({ role: "model-server", slot: 0, pin: { pid, start_ticks } });
  } catch { include({ role: "model-server", slot: 0, pin: null }); }

  const dir = input.env.IDHAZH_TEXT_ANALYSIS_PROCESS_DIR;
  const temp = input.env.RUNNER_TEMP;
  let watch: ObserveWorkTextProcesses | undefined;
  if (dir !== undefined && temp && isAbsolute(temp) && /^idhazh-text-analysis\.[a-zA-Z0-9]+$/u.test(dir)) {
    try {
      const directory = await regularLedgerPath(temp, dir, "directory",
        () => new Error("Text analysis launch directory is not private"));
      for (const entry of await readTextProcesses(directory)) include(entry);
      const profile = join(directory, "profile.json");
      const url = new URL(input.origin);
      let opened = false;
      watch = {
        async open(handle) {
          // This is the existing launcher's registration slot, never an input from the article.
          await writeFile(profile, JSON.stringify({
            handle, host: url.hostname.replace(/^\[|\]$/gu, ""), port: Number(url.port),
          }), { flag: "wx", mode: 0o600 });
          opened = true;
        },
        async close() {
          if (opened) await rm(profile);
          return new Set((await readTextProcesses(directory)).map(taskProcessSlotKey));
        },
      };
    } catch { include({ role: "text-analysis-api", slot: 0, pin: null }); }
  } else if (dir !== undefined) {
    incomplete = true;
  }
  if (incomplete) input.warn("work_process_inventory_incomplete");
  const inventory = OwnedProcessInventorySchema.parse({
    processes: entries, incomplete, ...(watch === undefined ? {} : { accept_late: true }),
  });
  return { inventory, watch };
}
