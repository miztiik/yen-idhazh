/** Which parts does this address have, read the way the committed collections read it? */
import { isIPv6 } from "node:net";

export type AddressParts = Readonly<{
  scheme: string; netloc: string; path: string; query: string; fragment: string;
}>;

export class InvalidAddressError extends Error {}

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*$/;

/** The same splitting as Python's urllib, which wrote the addresses the collections hold. */
export function splitAddress(url: string): AddressParts {
  let rest = url.replace(/^[\x00-\x20]+/, "").replace(/[\t\r\n]/g, "");
  let scheme = "";
  let netloc = "";
  let query = "";
  let fragment = "";
  const colon = rest.indexOf(":");
  if (colon > 0 && SCHEME.test(rest.slice(0, colon))) {
    scheme = rest.slice(0, colon).toLowerCase();
    rest = rest.slice(colon + 1);
  }
  if (rest.startsWith("//")) {
    const end = rest.slice(2).search(/[/?#]/);
    netloc = end < 0 ? rest.slice(2) : rest.slice(2, 2 + end);
    rest = end < 0 ? "" : rest.slice(2 + end);
    checkBrackets(netloc);
  }
  const hash = rest.indexOf("#");
  if (hash >= 0) {
    fragment = rest.slice(hash + 1);
    rest = rest.slice(0, hash);
  }
  const mark = rest.indexOf("?");
  if (mark >= 0) {
    query = rest.slice(mark + 1);
    rest = rest.slice(0, mark);
  }
  checkNormalisation(netloc);
  return { scheme, netloc, path: rest, query, fragment };
}

export function joinAddress(parts: AddressParts): string {
  let url = parts.path;
  if (parts.netloc !== "" || (["http", "https"].includes(parts.scheme) && (url === "" || url.startsWith("/")))) {
    if (url !== "" && !url.startsWith("/")) url = `/${url}`;
    url = `//${parts.netloc}${url}`;
  } else if (url.startsWith("//")) {
    url = `//${url}`;
  }
  if (parts.scheme !== "") url = `${parts.scheme}:${url}`;
  if (parts.query !== "") url = `${url}?${parts.query}`;
  if (parts.fragment !== "") url = `${url}#${parts.fragment}`;
  return url;
}

export function hostnameOf(netloc: string): string | null {
  const { host } = hostAndPort(netloc);
  if (host === "") return null;
  const zone = host.indexOf("%");
  return zone < 0 ? host.toLowerCase() : host.slice(0, zone).toLowerCase() + host.slice(zone);
}

export function portOf(netloc: string): number | null {
  const { port } = hostAndPort(netloc);
  if (port === "") return null;
  if (!/^[0-9]+$/.test(port)) throw new InvalidAddressError("port is not a number");
  const number = Number(port);
  if (number > 65535) throw new InvalidAddressError("port is out of range");
  return number;
}

function hostAndPort(netloc: string): { host: string; port: string } {
  const hostinfo = netloc.slice(netloc.lastIndexOf("@") + 1);
  const bracket = hostinfo.indexOf("[");
  if (bracket >= 0) {
    const [host, after] = splitFirst(hostinfo.slice(bracket + 1), "]");
    return { host, port: splitFirst(after, ":")[1] };
  }
  const [host, port] = splitFirst(hostinfo, ":");
  return { host, port };
}

function splitFirst(text: string, mark: string): [string, string] {
  const at = text.indexOf(mark);
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at + mark.length)];
}

function checkBrackets(netloc: string): void {
  if (netloc.includes("[") !== netloc.includes("]")) throw new InvalidAddressError("address is not valid");
  if (!netloc.includes("[")) return;
  const hostport = netloc.slice(netloc.lastIndexOf("@") + 1);
  const bracket = hostport.indexOf("[");
  let host = splitFirst(hostport, ":")[0];
  if (bracket >= 0) {
    const [inside, after] = splitFirst(hostport.slice(bracket + 1), "]");
    if (bracket > 0 || (after !== "" && !after.startsWith(":"))) throw new InvalidAddressError("address is not valid");
    host = inside;
  }
  const future = /^[vV][0-9a-fA-F]+\..+$/.test(host);
  if (!future && !isIPv6(host.split("%")[0]!)) throw new InvalidAddressError("address is not valid");
}

function checkNormalisation(netloc: string): void {
  if (/^[\x00-\x7f]*$/.test(netloc)) return;
  const bare = netloc.replace(/[@:#?]/g, "");
  const normal = bare.normalize("NFKC");
  if (normal !== bare && /[/?#@:]/.test(normal)) {
    throw new InvalidAddressError("address is not valid under NFKC normalisation");
  }
}
