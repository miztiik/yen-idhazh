/** How fast is one prepared model on the runtime's own benchmark? */
import { z } from "zod";
import type { SmallModel } from "./declare-serving-contracts";
import { runtimeEnvironment, runtimeExecutable } from "./own-engine";

const Speed = z.number().positive();
export const EngineSpeedSchema = z.strictObject({
  prefill_tokens_per_second: Speed,
  decode_tokens_per_second: Speed,
  init_seconds: z.number().nonnegative(),
  first_token_seconds: Speed,
});
export type EngineSpeed = z.infer<typeof EngineSpeedSchema>;

const LINES: Record<keyof EngineSpeed, RegExp> = {
  prefill_tokens_per_second: /^Prefill speed:\s+([\d.]+) tokens\/s$/mu,
  decode_tokens_per_second: /^Decode speed:\s+([\d.]+) tokens\/s$/mu,
  init_seconds: /^Init time:\s+([\d.]+) s$/mu,
  first_token_seconds: /^Time to first token:\s+([\d.]+) s$/mu,
};

export function readEngineSpeed(output: string): EngineSpeed {
  return EngineSpeedSchema.parse(Object.fromEntries(
    Object.entries(LINES).map(([name, pattern]) => [name, Number(pattern.exec(output)?.[1])]),
  ));
}

/** Reads the home the server prepared, so backend and threads match the served model. */
export async function measureEngineSpeed(input: {
  model: SmallModel; home: string; prefillTokens: number; decodeTokens: number; signal: AbortSignal;
}): Promise<EngineSpeed> {
  const child = Bun.spawn([
    runtimeExecutable(), "benchmark", input.model.id,
    "--prefill-tokens", String(input.prefillTokens), "--decode-tokens", String(input.decodeTokens),
  ], { env: runtimeEnvironment(input.home), stdin: "ignore", stdout: "pipe", stderr: "ignore", signal: input.signal });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`litert-lm benchmark failed for ${input.model.id}`);
  return readEngineSpeed(output);
}
