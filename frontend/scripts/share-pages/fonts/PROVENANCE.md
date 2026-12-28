# Share card fonts: Inter static instances

**Last Updated**: 2026-12-28

Which font files draw the share card images, and where did they come from?

The card renderer is not a browser and draws a variable font only at its default
weight, so these are static instances. They are build inputs, never published:
only the finished PNG reaches a reader.

| Field | Value |
| --- | --- |
| Family | Inter |
| Source package | `@fontsource/inter` 5.3.0, `files/inter-<subset>-<weight>-normal.woff2` |
| Licence | SIL Open Font License 1.1, in `LICENSE` beside this file |

| File | Draws | Bytes | SHA-256 |
| --- | --- | --- | --- |
| `inter-latin-300.woff2` | the wordmark, at the weight the site header uses | 23,916 | `be0276550393a72b94d673505567dceba801511d5e1ca5a87793190dc5d5a6ca` |
| `inter-latin-400.woff2` | the date and the column labels | 23,664 | `8909904ab6c872eb994093482a88a28eca2cd95912d7b6fecd72103b0dc07edc` |
| `inter-latin-700.woff2` | the headline and the newsroom count | 24,356 | `6f56409fd3d64bb85f7d070bce20749db2d66b6d63cec586cc22d1c761be2491` |
| `inter-latin-ext-400.woff2` | accented Latin letters at 400 | 35,000 | `6744a7f509ebc6ab220a6cd4ea77e898adf014f03d88dcda5d45d8a9feefb4e9` |
| `inter-latin-ext-700.woff2` | accented Latin letters at 700 | 36,244 | `143f9504f1377012aa3e39c90c4354ef429cb0494b9ac0e1437f1a81e5412236` |
| `inter-vietnamese-400.woff2` | Vietnamese letters at 400 | 4,972 | `547ad9fdaeb0ae43487f4b8a02e47c36553c0c0cb73c8aa98f93b7b615f6b55d` |
| `inter-vietnamese-700.woff2` | Vietnamese letters at 700 | 5,104 | `5fafa3829a16d9ea5ac3a67c51e54186353122790b604a3e361f96cab188da8b` |

A script outside these subsets, such as Devanagari or an emoji, is drawn as a
missing-glyph box on the card. The share page's text tags carry it whole.

## How to update

Take the files from the package without adding it as a dependency
(`npm pack @fontsource/inter@<version>`), copy them over under the names above,
then restate the version, the byte counts and the hashes.

## See also

- [`how-a-shared-story-gets-a-preview.md`](../../../../docs/architecture/publishing/how-a-shared-story-gets-a-preview.md) - what the card draws.
