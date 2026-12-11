"""The model-driven half of EON: one goal in a sentence, a loop of model calls and tool
calls, and a report at the end.

The ledger in ``eon/`` is the other half and needs no model. This package drives it: the
agent's only reach is the ledger plus one memory file, so a run cannot touch anything the
ledger cannot.
"""
