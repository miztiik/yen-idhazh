/** Which CloudEvents does the ONNX server write about its model and replies? */
import { createCloudEvent, createRootContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { z } from "zod";
import { ONNX_EVENT_SOURCE } from "./declare-event-source";
import { CompletionEventSchema, ModelLoadedEventSchema, ONNX_API_VERSION } from "./declare-serving-contracts";

function write<Data>(type: string, data: unknown, schema: z.ZodType<Data>, context: OperationMetadata) {
  writeEventLine(createCloudEvent({
    source: ONNX_EVENT_SOURCE, type, context, data: data as Data, parseData: value => schema.parse(value),
  }));
}

/** Also written when a new process replaces one that timed out or crashed. */
export function reportModelLoaded(data: Omit<z.infer<typeof ModelLoadedEventSchema>, "version">) {
  write("serve-onnx.model-loaded", { version: ONNX_API_VERSION, ...data }, ModelLoadedEventSchema, createRootContext());
}

export function reportCompletion(data: Omit<z.infer<typeof CompletionEventSchema>, "version">) {
  write("serve-onnx.completion", { version: ONNX_API_VERSION, ...data }, CompletionEventSchema, createRootContext());
}
