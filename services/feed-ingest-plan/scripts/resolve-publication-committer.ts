/** Resolve the same canonical publication identity Git uses for this repository. */
import { SafePersistDataCommitterSchema } from "@idhazh/data-delivery";

// The repository's mailmap names this platform squash-commit address as the alias.
const SQUASH_COMMIT_ALIAS = "<noreply@github.com>";

export async function resolvePublicationCommitter(root: string) {
  const command = Bun.spawn(["git", "check-mailmap", "--", SQUASH_COMMIT_ALIAS], {
    cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe",
  });
  const [code, output] = await Promise.all([command.exited, new Response(command.stdout).text()]);
  const mapped = /^([^<>]+) <([^<>]+)>$/.exec(output.trim());
  if (code !== 0 || mapped === null) throw new Error("Cannot resolve the repository publication identity from .mailmap");
  return SafePersistDataCommitterSchema.parse({ name: mapped[1], email: mapped[2] });
}
