/** Which bounded host readings form a reconcilable work run? */
type Host = Readonly<{ date: string; run_id: string; shard: number }>;
export type ConsoleBandHostReading = Readonly<{
  host: Host;
  totals: Readonly<{ tokens: number; seconds: number }> | null;
}>;
export type ConsoleBandMachineFacts = {
  refused: number; shards: number; reported: number; read_spread: number | null; read_shards: number;
};

const notMachineEvidence = new Set([
  "date", "run_id", "job", "shard", "version", "model_load_ms",
  "server_prompt_tokens", "server_prompt_seconds",
]);

function oneRun(rows: readonly ConsoleBandHostReading[], planned: number | undefined): ConsoleBandMachineFacts | null {
  if (new Set(rows.map(row => row.host.date)).size > 1) return null;
  const byShard = new Map<number, ConsoleBandHostReading[]>();
  for (const row of rows) {
    const group = byShard.get(row.host.shard) ?? [];
    group.push(row);
    byShard.set(row.host.shard, group);
  }
  const rates: number[] = [];
  for (const group of byShard.values()) {
    const hosts = new Set(group.map(row => JSON.stringify(Object.fromEntries(
      Object.entries(row.host).filter(([key]) => !notMachineEvidence.has(key)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
    ))));
    if (hosts.size > 1) return null;
    const pairs = new Map<string, NonNullable<ConsoleBandHostReading["totals"]>>();
    for (const row of group) if (row.totals !== null) pairs.set(JSON.stringify([row.totals.tokens, row.totals.seconds]), row.totals);
    if (pairs.size === 1) {
      const pair = pairs.values().next().value!;
      const rate = pair.tokens / pair.seconds;
      if (Number.isFinite(rate)) rates.push(rate);
    }
  }
  if (planned !== undefined && (planned < 1 || byShard.size > planned || [...byShard.keys()].some(shard => shard >= planned))) return null;
  const minimum = Math.min(...rates);
  return {
    refused: 0, shards: planned ?? 0, reported: byShard.size,
    read_spread: rates.length >= 2 && minimum > 0 ? Math.max(...rates) / minimum : null,
    read_shards: rates.length,
  };
}

export function consoleBandMachineFacts(
  rows: readonly ConsoleBandHostReading[], planned: Readonly<Record<string, number>>,
): ConsoleBandMachineFacts {
  const runs = new Map<string, ConsoleBandHostReading[]>();
  for (const row of rows) {
    const group = runs.get(row.host.run_id) ?? [];
    group.push(row);
    runs.set(row.host.run_id, group);
  }
  let refused = 0;
  let newest: ConsoleBandMachineFacts | null = null;
  for (const runId of [...runs.keys()].sort().reverse()) {
    const facts = oneRun(runs.get(runId)!, planned[runId]);
    if (facts === null) refused++;
    else if (newest === null) newest = facts;
  }
  return { ...(newest ?? { shards: 0, reported: 0, read_spread: null, read_shards: 0 }), refused };
}
