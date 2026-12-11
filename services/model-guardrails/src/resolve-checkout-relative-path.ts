/** How is a directory or file named inside a private listener startup scope, which holds only checkout-relative POSIX paths? */
import { isAbsolute, relative, resolve } from "node:path";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";

/** A path may lie outside the checkout (a runner's temporary directory); one on another drive has no relative name and fails. */
export function toCheckoutRelativePosix(root: string, target: string): string {
  const resolved = isAbsolute(target) ? resolve(target) : resolve(root, target);
  const named = relative(resolve(root), resolved).replaceAll("\\", "/");
  return PrivatePathSchema.parse(named === "" ? "." : named);
}
