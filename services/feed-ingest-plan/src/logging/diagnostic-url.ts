/** Remove credentials, query values and fragments from diagnostic addresses. */
import { hasUrlCredentials } from "@idhazh/common-contracts";

export function diagnosticUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || hasUrlCredentials(url)) return undefined;
    url.search = "";
    url.hash = "";
    return url.href.length <= 512 ? url.href : undefined;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return undefined;
  }
}
