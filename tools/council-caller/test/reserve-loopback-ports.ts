/** Hold loopback ports that no two share a number until the caller has written them into one configuration. */

/**
 * A port released before the next one is chosen can be handed out again, so every candidate stays bound until
 * all are chosen. A port that a config already names is dropped, never returned.
 */
export async function reserveLoopbackPorts(
  count: number, options: { hostname?: string; avoid?: ReadonlySet<number> } = {},
) {
  const { hostname = "127.0.0.1", avoid = new Set<number>() } = options;
  const kept: ReturnType<typeof Bun.serve>[] = [];
  const dropped: ReturnType<typeof Bun.serve>[] = [];
  while (kept.length < count) {
    const candidate = Bun.serve({ hostname, port: 0, fetch: () => new Response() });
    (avoid.has(candidate.port!) ? dropped : kept).push(candidate);
  }
  await Promise.all(dropped.map(candidate => candidate.stop(true)));
  return {
    ports: kept.map(candidate => candidate.port!),
    release: async () => { await Promise.all(kept.map(candidate => candidate.stop(true))); },
  };
}
