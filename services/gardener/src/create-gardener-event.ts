/** How is a Gardener event created, traced and read back through the closed table of event types? */
import {
  CloudEventSchema, createChildContext, createCloudEvent, GARDENER_EVENT_DATA_SCHEMAS, GARDENER_EVENT_TYPES, readTraceContext,
} from "@idhazh/common-contracts";
import type {
  CloudEvent, GardenerCloudEvent, GardenerEventData, GardenerEventName, OperationMetadata,
} from "@idhazh/common-contracts";

// The logical producer. It names the service and not a source path, so it stays when the code moves.
export const GARDENER_EVENT_SOURCE = "/services/gardener" as const;

type EventOf<Name extends GardenerEventName> = CloudEvent<GardenerEventData<Name>> & {
  type: (typeof GARDENER_EVENT_TYPES)[Name];
};

/** One new occurrence of `name` on an operation the caller already allocated. The carrier is the operation's. */
export function createGardenerEvent<Name extends GardenerEventName>(
  name: Name, input: { context: OperationMetadata; data: unknown },
): EventOf<Name> {
  const schema = GARDENER_EVENT_DATA_SCHEMAS[name];
  return createCloudEvent({
    source: GARDENER_EVENT_SOURCE, type: GARDENER_EVENT_TYPES[name], context: input.context, data: input.data,
    parseData: value => schema.parse(value) as GardenerEventData<Name>,
  }) as EventOf<Name>;
}

const NAME_BY_TYPE: ReadonlyMap<string, GardenerEventName> = new Map(
  (Object.keys(GARDENER_EVENT_TYPES) as GardenerEventName[]).map(name => [GARDENER_EVENT_TYPES[name], name]),
);

/** The event a line says it is, or undefined when its type is not in the closed table or anything else is off. */
export function readGardenerEvent(raw: unknown): GardenerCloudEvent | undefined {
  const envelope = CloudEventSchema.safeParse(raw);
  if (!envelope.success || envelope.data.source !== GARDENER_EVENT_SOURCE) return undefined;
  const name = NAME_BY_TYPE.get(envelope.data.type);
  if (name === undefined) return undefined;
  const data = GARDENER_EVENT_DATA_SCHEMAS[name].safeParse(envelope.data.data);
  // The table pairs each type with its data schema, which the compiler cannot follow through a lookup by name.
  return data.success ? { ...envelope.data, data: data.data } as GardenerCloudEvent : undefined;
}

/** The operation one request runs in: a child of the caller's when it sent a trace, else of the process's own. */
export function createRouteContext(headers: Headers, fallback: OperationMetadata): OperationMetadata {
  const parent = readTraceContext({
    traceparent: headers.get("traceparent") ?? undefined,
    tracestate: headers.get("tracestate") ?? undefined,
  });
  return createChildContext(parent ?? fallback);
}
