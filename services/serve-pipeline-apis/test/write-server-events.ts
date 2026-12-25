/** Exercise the real event writer in a child so stderr is observed without replacement. */
import { createCloudEvent, createRootContext } from "@idhazh/common-contracts";
import { ServerEventDataSchema, ServerRunSchema } from "../src/server-evidence";
import { createServerEventWriter } from "../src/write-server-event";
import { z } from "zod";

const input = z.strictObject({
  directory: z.string(), source: z.string(), run: ServerRunSchema, module_line: z.string().optional(), annotate: z.boolean().optional(),
}).parse(await Bun.stdin.json());
const DiagnosticSchema = ServerEventDataSchema.pick({
  phase: true, code: true, severity: true,
}).strip();
const NativeSchema = z.strictObject({ native: z.string() });
const NativeDataSchema = z.strictObject({ name: z.string() });
const { annotate, ...writerInput } = input;
// A line that names a native event is relayed as one, as a group's own events are; any other line is a lifecycle diagnostic.
const writer = createServerEventWriter<unknown, z.infer<typeof NativeDataSchema>>({ ...writerInput, group: "machine", decode: raw => {
  const native = NativeSchema.safeParse(raw);
  if (native.success) {
    return { kind: "native_event", createEvent: source => createCloudEvent({
      source, type: "fixture_native", context: createRootContext(), data: { name: native.data.native }, parseData: value => NativeDataSchema.parse(value),
    }) };
  }
  const event = DiagnosticSchema.safeParse(raw);
  return event.success ? { kind: "event", data: event.data } : { kind: "invalid" };
}, ...(annotate === true ? { annotate: event => ({ before: [`::group::${event.data.name}`], after: ["::endgroup::"] }) } : {}) });
writer.write({ phase: "starting" });
if (input.module_line !== undefined) writer.acceptModuleLine(input.module_line);
writer.write({ phase: "stopped", exit_code: 0 });
writer.close();
console.log(JSON.stringify({ available: writer.available, filename: writer.filename }));
