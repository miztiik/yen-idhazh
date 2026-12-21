/** Apply the inherited JSON media and integer admission rules before scoring. */
import { MIMEType } from "node:util";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import type { Settings } from "./declare-cluster-contracts";

// JSON Schema integers also admit 1.0; the original strict JSON reader does not.
const integerFields = new Set(["attempt", "introduced_by_run", "carried_by"]);
const parseWithSource = JSON.parse as (
  text: string, reviver: (key: string, value: unknown, context?: { source: string }) => unknown,
) => unknown;

export function readClusterRequest(request: Request, settings: Settings, onCleanupError: () => void) {
  const contentType = request.headers.get("content-type");
  const contentEncoding = request.headers.get("content-encoding") ?? "identity";
  let media: MIMEType | undefined;
  if (contentType !== null) {
    try { media = new MIMEType(contentType); }
    catch (error) { if (!(error instanceof TypeError)) throw error; }
  }
  if (media?.essence !== "application/json" || (media.params.get("charset") ?? "utf-8").toLowerCase() !== "utf-8"
    || contentEncoding.toLowerCase() !== "identity") {
    throw new CommandBodyError(400, "Cluster accepts uncompressed UTF-8 JSON", "UNSUPPORTED_MEDIA");
  }
  const length = request.headers.get("content-length");
  if (length !== null && !/^[0-9]+$/.test(length)) throw new CommandBodyError(400, "Invalid content length");
  return readOperatorCommand(request, settings.host.listener.max_body_bytes, {
    ms: settings.host.listener.body_read_timeout_ms, onCleanupError, preserveBom: true,
    parseJson: text => parseWithSource(text, (key, value, context) => {
      if (integerFields.has(key) && typeof value === "number" && (context === undefined || /[.eE]/.test(context.source))) {
        throw new SyntaxError("Cluster integer field did not use an integer");
      }
      return value;
    }),
  });
}
