/** How does a topic job run one `gh` command and read what it answers? */

/** A test hands in recorded answers here, so the code that reads them runs as it ships. */
export type GhRun = (args: readonly string[]) => Promise<Readonly<{ code: number; stdout: string; stderr: string }>>;

/** `gh` reads GH_TOKEN or GITHUB_TOKEN from the job's environment. */
export function createGhRun(timeoutMs: number, signal: AbortSignal): GhRun {
  return async args => {
    const child = Bun.spawn(["gh", ...args], {
      stdin: "ignore", stdout: "pipe", stderr: "pipe",
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    return { code, stdout, stderr };
  };
}
