"""What an article is about, read out of the article rather than declared for it.

A feed declares a vertical and a kind, and every item it carries inherits both
whatever the item says. The model that already reads the whole article for the
summary can answer those questions from the text instead, and this package is
where it asks.

`calls.py` builds the summary request and its optional chart continuation.
There is no package-level re-export: callers import the submodule they use.
"""
