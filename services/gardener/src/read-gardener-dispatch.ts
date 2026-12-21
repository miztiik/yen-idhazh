/** Which manual dispatch selection does this wake carry, read from the event file the runner wrote? */
import { GardenerDispatchRefusal } from "./declare-gardener-refusals";

// The runner's name for a manual start. Any other event, a schedule for one, carries no selection and its
// event file is never read.
export const MANUAL_DISPATCH_EVENT = "workflow_dispatch";

export type GardenerDispatch = {
  // The runner's event name (`GITHUB_EVENT_NAME`).
  readonly event: string;
  readonly telemetry_proof: boolean;
  readonly force: boolean;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEvent(eventText: string | undefined): unknown {
  const unreadable = () => new GardenerDispatchRefusal("could not read the gardener workflow dispatch event");
  if (eventText === undefined) throw unreadable();
  try {
    return JSON.parse(eventText);
  } catch {
    throw unreadable();
  }
}

function readInputs(eventText: string | undefined): Record<string, unknown> {
  const event = parseEvent(eventText);
  const inputs = isObject(event) ? (Object.hasOwn(event, "inputs") ? event.inputs : {}) : null;
  if (!isObject(inputs)) throw new GardenerDispatchRefusal("gardener workflow dispatch inputs must be an object");
  return inputs;
}

// The runner may send a boolean input as the boolean or as its word. Nothing else says yes or no, and an
// absent input says no.
function readFlag(inputs: Record<string, unknown>, name: string): boolean | undefined {
  const value = Object.hasOwn(inputs, name) ? inputs[name] : false;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return undefined;
}

function requireFlag(inputs: Record<string, unknown>, name: string): boolean {
  const flag = readFlag(inputs, name);
  if (flag === undefined) throw new GardenerDispatchRefusal(`gardener dispatch input ${name} must be boolean`);
  return flag;
}

/**
 * Judge the event the runner wrote. `eventText` is the event file's text, or undefined when the runner named
 * no file or the file could not be read; the caller reads it, so this stays a pure function of its inputs.
 */
export function readGardenerDispatch(eventName: string | undefined, eventText: string | undefined): GardenerDispatch {
  const event = eventName ?? "";
  if (event !== MANUAL_DISPATCH_EVENT) return { event, telemetry_proof: false, force: false };
  const inputs = readInputs(eventText);
  const telemetryProof = requireFlag(inputs, "telemetry_proof");
  // The planner only refuses a `force` that sits beside a proof. Without one it is the history job's input,
  // so a value this reader cannot read is left to that job and reads as no.
  const force = telemetryProof ? requireFlag(inputs, "force") : (readFlag(inputs, "force") ?? false);
  return { event, telemetry_proof: telemetryProof, force };
}
