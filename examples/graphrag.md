# GraphRAG: questions over the graph

Use case: **GraphRAG / AI assistant**. Run on 2026-12-02 in Claude Code (headless, Claude Opus 5.5) with placegraph-mcp as the only MCP server. The prompt doesn't name any tool.

A follow-up in the same conversation as [the competitive graph example](competitive-graph.md).

## Prompt

> I own Houndstooth Coffee. Using that graph: which shops do my customers compare me with, which of those are in my own cluster and which come from other clusters, and draw me a Mermaid diagram of my part of the graph.

## What Claude called

1. `alternatives` {"place_id": "0x8644b50847967b9f:0x9c58a6fceb42fe15", "hops": 1, "limit": 50}
1. `export_graph` {"format": "json"}

About 1 min end to end. Apify cost: **$0 (reuses the graph job)**.

## Answer

Your customers compare Houndstooth with 8 shops. Four are in your own cluster, a group of nearby downtown spots. The other four come from other clusters: the two citywide favorites (Mozart's and Radio) and two East Austin specialty shops.

The data is the "People also search for" panel Google Maps shows next to your listing, so this is a list of the places people look at alongside you. Houndstooth shows up as the downtown location, near W 4th St.

## Who your customers compare you with

| Shop | Distance | Rating (reviews) | Cluster |
|---|---|---|---|
| Halcyon (coffee and cocktail bar) | 265 m | 4.3 (2,076) | **Your cluster** |
| Jo's Coffee – Downtown | 319 m | 4.4 (1,425) | **Your cluster** |
| Fleet Coffee (Rainey St) | 827 m | 4.6 (48) | **Your cluster** |
| Cuvee Coffee Bar (E 6th) | 2.2 km | 4.5 (899) | **Your cluster** |
| Flat Track Coffee | 1.8 km | 4.7 (890) | Specialty |
| Figure 8 Coffee Purveyors | 2.2 km | 4.7 (817) | East Austin |
| Mozart's Coffee Roasters | 5.1 km | 4.5 (11,077) | Hangout favorites |
| Radio Coffee & Beer | 5.8 km | 4.6 (4,030) | Hangout favorites |

Your own rating is 4.5. What this shows:

- **Your own cluster is decided by location more than coffee style.** Halcyon and Jo's are within a few blocks of you, and neither is a specialty coffee shop. These are the places someone near 4th St weighs against you on the spot.
- **The other clusters are where you're compared on quality.** Flat Track and Figure 8 are East Austin specialty shops rated 4.7, above your 4.5. Mozart's and Radio are the two shops everyone in Austin gets compared to. Being next to them puts you on the citywide shortlist, but they're 5–6 km away, so they probably aren't taking your weekday customers.
- **Flat Track is your only two-way link.** It lists you and you list it. Houndstooth appears in only one other shop's panel (Flat Track's). The seven other shops on your list don't list you back, so customers don't come to you from their pages. That's the biggest finding: people find their way out of your page, but almost nobody finds their way in.

## Diagram

```mermaid
graph LR
  H(["Houndstooth Coffee 4.5"])

  subgraph own["Your cluster: downtown"]
    HAL["Halcyon 4.3 · 265 m"]
    JO["Jo's Coffee Downtown 4.4 · 319 m"]
    FL["Fleet Coffee 4.6 · 827 m"]
    CU["Cuvee Coffee Bar 4.5 · 2.2 km"]
  end

  subgraph spec["Specialty cluster"]
    FT["Flat Track 4.7 · 1.8 km"]
  end

  subgraph east["East Austin cluster"]
    F8["Figure 8 4.7 · 2.2 km"]
  end

  subgraph hang["Hangout favorites"]
    MZ["Mozart's 4.5 · 5.1 km"]
    RA["Radio Coffee & Beer 4.6 · 5.8 km"]
  end

  H --> HAL
  H --> JO
  H --> FL
  H --> CU
  H <--> FT
  H --> F8
  H --> MZ
  H --> RA
```

Each arrow points from the shop's listing to a shop it lists; the double arrow means both list each other.

## Caveats

- **The cluster assignments disagree with my earlier summary.** That summary placed Houndstooth in the specialty cluster with Flat Track and Fleet. The per-shop lookup I ran now puts you with Fleet, Cuvee, Jo's and Halcyon instead, and Flat Track outside. The cluster numbers don't match between the two outputs either, so the grouping seems to change from run to run around you. Treat the line between "your cluster" and the specialty cluster as soft.
- **I couldn't check this against the full graph.** I tried to read the full exported graph to settle the cluster question and look further out, but that command was declined. If you approve it, I can confirm the clusters and add the shops two steps away (your competitors' competitors) to the diagram. That costs nothing extra.
- **The sample is small.** It started from 30 shops with 8 comparisons each, so a shop listing you might simply not have been in it.

This question used the existing data, so it cost nothing. The total is still $0.47.

## Since this run

- The answer's caveat about clusters changing between outputs was a bug: `alternatives` clustered a different graph (off-category places included) than `competitor_graph`. Both use the job's setting now, so community ids match.
- Claude tried to post-process the full JSON export in a shell to draw the diagram (declined here). `export_graph` now takes `focus_place_id` (and `focus_hops`) and returns one place's neighbourhood, e.g. as Mermaid.
