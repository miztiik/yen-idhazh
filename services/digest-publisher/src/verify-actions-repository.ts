/** Does the Actions repository identity name the verified Git origin? */
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SSH_ORIGIN = /^git@([A-Za-z0-9.-]+):([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;

export function verifyActionsRepository(input: {
  origin: string;
  serverUrl: string;
  repository: string;
}) {
  let server: URL;
  try { server = new URL(input.serverUrl); }
  catch { throw new Error("Actions repository identity is invalid"); }
  const validHost = server.hostname.split(".").every(label =>
    /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label));
  if (server.protocol !== "https:" || server.username || server.password
    || !validHost || server.pathname !== "/" || server.search || server.hash
    || !REPOSITORY.test(input.repository)) {
    throw new Error("Actions repository identity is invalid");
  }
  const scp = SSH_ORIGIN.exec(input.origin);
  let host: string;
  let path: string;
  if (scp !== null) {
    host = scp[1]!.toLowerCase();
    path = scp[2]!;
  } else {
    let remote: URL;
    try { remote = new URL(input.origin); }
    catch { throw new Error("Git origin is not a supported GitHub URL"); }
    if ((remote.protocol !== "https:" && remote.protocol !== "ssh:")
      || remote.password || (remote.protocol === "https:" && remote.username)
      || (remote.protocol === "ssh:" && remote.username !== "git")
      || remote.search || remote.hash
      || (remote.protocol === "https:" && remote.host.toLowerCase() !== server.host.toLowerCase())) {
      throw new Error("Git origin is not a supported GitHub URL");
    }
    host = remote.hostname.toLowerCase();
    path = remote.pathname.slice(1);
  }
  const repository = path.endsWith(".git") ? path.slice(0, -4) : path;
  if (host !== server.hostname.toLowerCase() || !REPOSITORY.test(repository)
    || repository.split("/").some(part => part === "." || part === "..")
    || repository.toLowerCase() !== input.repository.toLowerCase()) {
    throw new Error("Actions repository does not match the Git origin");
  }
  return { hostname: server.host, repository };
}
