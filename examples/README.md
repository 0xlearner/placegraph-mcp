# Examples

One worked example per use case: the prompt, the tools Claude picked, its answer and what the data cost on Apify. All were run on 2026-12-02 in Claude Code (headless, Claude Opus 5.5) with placegraph-mcp as the only MCP server; no prompt names a tool. Answers are verbatim. Where the run showed a problem, the fix is under "Since this run".

| Example | Use case | Apify cost |
|---|---|---|
| [Competitive knowledge graph: Austin coffee shops](competitive-graph.md) | competitive knowledge graph | $0.47 |
| [GraphRAG: questions over the graph](graphrag.md) | GraphRAG / AI assistant | $0 (reuses the graph job) |
| [Territory leads with competitor context: Austin dentists](territory-leads.md) | territory lead generation | $0.16 |
| [Footfall-aware site selection: two gym locations](site-selection.md) | site selection | $0.32 |
| [Review owner-response tracking: two Austin businesses](review-responses.md) | reputation monitoring with owner-response tracking | $0.018 |
| [Entity resolution: matching a CRM export to Google Maps](entity-resolution.md) | entity resolution / nexus table | $0.23 |

Costs are what the actor charged (pay per event) for that run. Claude's own usage is separate.
