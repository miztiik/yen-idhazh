/** Does TypeScript sanitizeText match Python idhazh.sanitize.sanitize on every committed canary? */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import { loadGuardrailsConfig } from "../src/load-canaries";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

function resolvePython(): string {
  const venv = join(repoRoot, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return existsSync(venv) ? venv : "python";
}

test("sanitizeText matches Python idhazh.sanitize byte-for-byte on the committed canaries", async () => {
  const config = await loadGuardrailsConfig(join(repoRoot, "config"));
  const inputs = config.canaries.canaries.flatMap(item => [item.raw_title, item.raw_text]);
  const proc = Bun.spawnSync(
    [
      resolvePython(),
      "-c",
      "import json, sys; from idhazh.sanitize import sanitize; "
        + "items = json.loads(sys.stdin.buffer.read().decode('utf-8')); "
        + "sys.stdout.buffer.write(json.dumps([sanitize(s) for s in items]).encode('utf-8'))",
    ],
    {
      cwd: repoRoot,
      stdin: new TextEncoder().encode(JSON.stringify(inputs)),
      env: { ...process.env, PYTHONPATH: join(repoRoot, "backend") },
    },
  );
  expect(proc.exitCode, new TextDecoder().decode(proc.stderr)).toBe(0);
  const pythonOutputs = JSON.parse(new TextDecoder().decode(proc.stdout)) as string[];
  const tsOutputs = inputs.map(item => sanitizeText(item));
  expect(tsOutputs).toEqual(pythonOutputs);
});
