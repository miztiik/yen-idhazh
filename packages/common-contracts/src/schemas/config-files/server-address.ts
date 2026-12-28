/** Is a configured server address only a scheme, a host and a port, and is that host this machine? */

/** Every route replaces the whole path, so a prefix would vanish: only trailing slashes may follow the port. */
export function readServerAddress(address: string): { host: string; port: number } | null {
  const found = /^https?:\/\/(\[[0-9A-Fa-f:.]+\]|[^/:?#@\s[\]]+):([0-9]{1,5})\/*$/i.exec(address);
  if (found === null || Number(found[2]) > 65_535 || !URL.canParse(address)) return null;
  return { host: found[1]!.toLowerCase(), port: Number(found[2]) };
}

/** A loopback literal or `localhost`, never a name a resolver answers for. */
export function isThisMachine(host: string): boolean {
  if (host === "localhost") return true;
  if (/^127\.(?:[0-9]{1,3}\.){2}[0-9]{1,3}$/.test(host)) return host.split(".").every((part) => Number(part) <= 255);
  return host.startsWith("[") && new URL(`http://${host}`).hostname === "[::1]";
}
