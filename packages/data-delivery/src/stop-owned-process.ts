/** How is an owned process and its descendants stopped before returning? */
export async function stopOwnedProcess(
  child: ReturnType<typeof Bun.spawn>,
  timeoutMs: number,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    }
    return;
  }
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "$all = @(Get-CimInstance Win32_Process)",
    `$pending = @(${child.pid})`,
    "$ids = @()",
    "while ($pending.Count -gt 0) {",
    "  $ids += $pending",
    "  $pending = @($all | Where-Object { $_.ParentProcessId -in $pending } | ForEach-Object { $_.ProcessId })",
    "}",
    "foreach ($id in $ids) {",
    "  $process = Get-Process -Id $id -ErrorAction SilentlyContinue",
    "  if ($null -ne $process) { Stop-Process -Id $id -Force -ErrorAction Stop }",
    "}",
    "exit 0",
  ].join("\n");
  const killer = Bun.spawn(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command], {
    stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: timeoutMs,
  });
  const [output, detail, code] = await Promise.all([
    new Response(killer.stdout).text(), new Response(killer.stderr).text(), killer.exited,
  ]);
  if (code !== 0) throw new Error(`Could not stop the owned process (exit ${code}): ${(detail || output).trim()}`);
}
