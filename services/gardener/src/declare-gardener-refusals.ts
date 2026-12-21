/** How does a refused Gardener planning input name itself without quoting the text that broke the rule? */

/** The config, or one declaration it names, is missing, unreadable or breaks its contract. */
export class GardenerDeclarationRefusal extends Error {
  // `file` is a repository-relative POSIX path. `rule` is our own wording for the rule that broke and
  // never text copied from the file, so a refusal can be logged without carrying the file with it.
  constructor(readonly file: string, readonly rule: string) {
    super(`${file} ${rule}`);
    this.name = "GardenerDeclarationRefusal";
  }
}

/** The manual dispatch that started the wake asks for something a wake cannot do. */
export class GardenerDispatchRefusal extends Error {
  constructor(readonly rule: string) {
    super(rule);
    this.name = "GardenerDispatchRefusal";
  }
}
