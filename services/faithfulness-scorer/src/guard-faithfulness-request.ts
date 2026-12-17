/** How does the faithfulness listener verify loopback host, origin, and private lease? */
import { timingSafeEqual } from "node:crypto";
import { LEASE_HEADER } from "./declare-faithfulness-api";

export type CallerRefusalCode = "HOST_FORBIDDEN" | "ORIGIN_FORBIDDEN" | "LEASE_FORBIDDEN";

export function checkFaithfulnessCaller(
  request: Request,
  expectedHost: string,
  expectedLease: Buffer,
): CallerRefusalCode | null {
  if (request.headers.get("host") !== expectedHost) return "HOST_FORBIDDEN";
  if (request.headers.has("origin")) return "ORIGIN_FORBIDDEN";
  const supplied = Buffer.from(request.headers.get(LEASE_HEADER) ?? "", "utf8");
  if (supplied.length !== expectedLease.length || !timingSafeEqual(expectedLease, supplied)) {
    return "LEASE_FORBIDDEN";
  }
  return null;
}
