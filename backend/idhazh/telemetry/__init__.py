"""Everything that observes this pipeline, one module per question.

`docs/concepts/telemetry.md` owns the concept, and these modules are that page's
own sections: where a committed trace lives and what one of its spans records,
what one item took, and what the host did while it ran.

`publish/` holds the other half - every projection of those observations a run
writes.

The package owns who fills a row, never what the row is. Every shape it produces
is declared in `idhazh.contracts` (Guardrail #3).

No name is re-exported from this file. A caller imports from the module that owns
the name, so there is one name for one thing (Guardrail #6).
"""

from __future__ import annotations
