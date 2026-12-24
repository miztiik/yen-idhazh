"""Which operator projections of the run record are still written in Python, one module per payload.

`source_health.py` folds the source-health view and `series.py` says where the
console's folder sits. The console band and the day record are written by the
TypeScript digest publication (`backend/digest-publication`).

The product's own producers are deliberately not here. `frontend/public/digest/`
and `frontend/public/assist/` are what a reader came for, and this package is
what the operator reads about the run that built them.

No name is re-exported from this file. A publisher is imported from the module
that owns it, so there is one name for one thing (Guardrail #6).
"""

from __future__ import annotations
