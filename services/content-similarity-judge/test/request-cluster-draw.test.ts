/** A draw waits only for its committed limit, and a limit that runs out fails by name. */
import { expect, test } from "bun:test";
import { ClusterDrawTimeout } from "../src/declare-cluster-draw-failure";
import { requestClusterDraw } from "../src/open-cluster-draw";

// Accepts the draw and holds it unanswered, as a helper that is still encoding does.
function openSilentListener(requestMs: number) {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0, idleTimeout: 0,
    fetch: async () => { await held; return new Response(null, { status: 204 }); },
  });
  return {
    plan: { origin: `http://127.0.0.1:${server.port}`, requestMs, responseBytes: 1024 },
    close: () => { release(); return server.stop(true); },
  };
}

test("a draw with no reply by its committed limit fails as ClusterDrawTimeout", async () => {
  const { plan, close } = openSilentListener(300);
  try {
    await expect(requestClusterDraw(plan, {}, "{}", new AbortController().signal)).rejects.toBeInstanceOf(ClusterDrawTimeout);
  } finally { await close(); }
});

test("a caller that leaves before the limit gets its own reason, not a timeout", async () => {
  const { plan, close } = openSilentListener(60_000);
  try {
    const reason = new Error("caller left");
    const caller = new AbortController();
    setTimeout(() => caller.abort(reason), 100);
    await expect(requestClusterDraw(plan, {}, "{}", caller.signal)).rejects.toBe(reason);
  } finally { await close(); }
});
