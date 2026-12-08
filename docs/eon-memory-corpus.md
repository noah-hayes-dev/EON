# EON's memory corpus

The corpus lives outside this repository, at `~/eon-memory/eon-memory.vault.jsonl`, because it is the user's own history and must never be committed or pushed. `src/agents/memory-recall.ts` reads it from there; set `EON_MEMORY_CORPUS_FILE` to use another copy. Rebuild it with `scripts/eon-memory-seed.mts`, writing to that path, and do not copy it back into the tree: the old in-tree path and the `eon-memory/` directory are both gitignored.
