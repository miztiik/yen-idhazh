/** Does TypeScript sanitizeText match Python idhazh.sanitize.sanitize on every committed canary, apart from the characters only TypeScript deletes? */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import { loadGuardrailsConfig } from "../src/load-canaries";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

// The invisible code points only the TypeScript cleaner deletes. Python is given the text without them, so every
// other difference between the two cleaners still fails this test.
const TYPESCRIPT_ONLY = /[\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2065-\u206f\u3164\ufe00-\ufe0f\uffa0\ufff0-\ufff8\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0080}-\u{e0fff}]/gu;

function resolvePython(): string {
  const venv = join(repoRoot, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return existsSync(venv) ? venv : "python";
}

// Each default-ignorable, control or whitespace code point between two letters: the single-character cases a
// cleaner can treat differently without any canary containing the character.
function probeEachCharacter(): string[] {
  const interesting = /[\p{Default_Ignorable_Code_Point}\p{Cc}\s]/u;
  const probes: string[] = [];
  for (let codePoint = 0; codePoint <= 0x10ffff; codePoint++) {
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
    const character = String.fromCodePoint(codePoint);
    if (interesting.test(character)) probes.push(`a${character}b`);
  }
  return probes;
}

test("sanitizeText matches Python idhazh.sanitize on the committed canaries and on each single invisible character", async () => {
  const config = await loadGuardrailsConfig(join(repoRoot, "config"));
  const inputs = [...config.canaries.canaries.flatMap(item => [item.raw_title, item.raw_text]), ...probeEachCharacter()];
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
      stdin: new TextEncoder().encode(JSON.stringify(inputs.map(item => item.replace(TYPESCRIPT_ONLY, "")))),
      env: { ...process.env, PYTHONPATH: join(repoRoot, "backend") },
    },
  );
  expect(proc.exitCode, new TextDecoder().decode(proc.stderr)).toBe(0);
  const pythonOutputs = JSON.parse(new TextDecoder().decode(proc.stdout)) as string[];
  const tsOutputs = inputs.map(item => sanitizeText(item));
  expect(tsOutputs).toEqual(pythonOutputs);
});
