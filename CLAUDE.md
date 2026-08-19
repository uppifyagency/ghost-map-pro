## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

The CLI is a project-local venv, NOT on PATH — always invoke it as `graphify-out/.venv/bin/graphify`
(recreate with `python3 -m venv graphify-out/.venv && graphify-out/.venv/bin/pip install graphifyy`).

Rules:
- For codebase questions, first run `graphify-out/.venv/bin/graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify-out/.venv/bin/graphify update .` to keep the graph current (AST-only, no API cost).
- Scope is governed by `.graphifyignore` (archived proposals, closed reviews, session logs, PoCs, icons stay out — indexing them makes the graph answer confidently about code that no longer exists). Widen or narrow the graph THERE, not by changing extraction flags.
- Never rebuild with `extract --force --code-only`: it drops every doc node, and this corpus keeps its function-level maps in `docs/codebase-map/` — without them the graph can still say what calls what but knows nothing about why. A full rebuild must re-run the semantic pass over the docs too (the `/graphify` skill dispatches subagents for it; ~1M input tokens for ~100 docs). `graph.json` also refuses to shrink (#479), so a smaller rebuild silently needs `--force` — check the node count before and after.
