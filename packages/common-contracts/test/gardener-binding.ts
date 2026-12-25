/** Which answers does TypeScript give for the retention window and the ledger-fault words Python also holds? */
import { LedgerFaultSchema, WindowSchema } from "../src/index";

// The window cases arrive as JSON on stdin; each answer is whether the schema accepted it and the value it kept.
const cases = await Bun.stdin.json() as unknown[];

process.stdout.write(`${JSON.stringify({
  results: cases.map(value => {
    const parsed = WindowSchema.safeParse(value);
    return parsed.success ? { accepted: true, value: parsed.data } : { accepted: false };
  }),
  vocabularies: {
    LedgerFault: LedgerFaultSchema.options, WindowUnit: WindowSchema.options.map(option => option.shape.unit.value),
  },
})}\n`);
