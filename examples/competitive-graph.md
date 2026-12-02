# Competitive knowledge graph: Austin coffee shops

Use case: **competitive knowledge graph**. Run on 2026-12-02 in Claude Code (headless, Claude Opus 5.5) with placegraph-mcp as the only MCP server. The prompt doesn't name any tool.

## Prompt

> Map the competitive landscape of coffee shops in Austin, TX: which shops do customers compare with each other, which ones are the anchors everybody gets compared to, and what clusters exist? Keep it under $1.

## What Claude called

1. `competitor_graph` {"query": "coffee shop", "location": "Austin, TX", "max_places": 30, "competitors_per_place": 8, "max_cost_usd": 0.95}
1. `job_status` (x4, polling)

About 9 min end to end. Apify cost: **$0.47**.

## Answer

I mapped how Austin coffee shops get compared, for **$0.47** in total. The data is Google Maps' "People also search for" (PAS) panels: the shops Google lists next to a shop as ones people also look at. I started from 30 top "coffee shop" results in Austin and took 8 PAS entries from each. That gave 123 places linked by 194 comparisons.

## The shops everyone gets compared to
"Listed by" is how many of the other shops' panels include that shop.

| # | Shop | Listed by | Rating (reviews) |
|---|---|---|---|
| 1 | **Mozart's Coffee Roasters** | 10 | 4.5 (11,077) |
| 2 | **Radio Coffee & Beer** | 10 | 4.6 (4,030) |
| 3 | **Figure 8 Coffee Purveyors** | 8 | 4.7 (817) |
| 4 | **Palomino Coffee** | 8 | 4.5 (536) |
| 5 | The Brew and Brew | 6 | 4.4 |
| 6 | Sa-Tén @ Canopy | 6 | 4.6 |
| 7 | Mercado Sin Nombre | 5 | 4.7 |
| 8–10 | Flat Track, Desnudo (East), Barrett's | 4 each | 4.6–4.8 |

Mozart's and Radio are the citywide benchmarks: shops in three different clusters point to them. Figure 8 and Flat Track also sit across three clusters each.

Palomino, Brew and Brew, Sa-Tén and Mercado Sin Nombre were not among the 30 starting shops. They became anchors only because other shops' panels keep listing them. That makes them the strongest sign of who people actually compare.

## Clusters
The method grouped shops into 14 clusters, and the grouping is fairly clean. The names below are my own labels, based on who is in each group.

1. **Hangouts with beer or late hours** (16 places): Radio, Mozart's, Epoch, Flightpath, Once Over, The Meteor, plus bars like Radio Rosewood and Cosmic Saltillo. People here compare places to spend time in, not just the coffee.
2. **Specialty / third-wave** (15): Flat Track, Fleet, Proud Mary, Houndstooth, Klerje, Lau Lau, Civil Goat, Mañana.
3. **East Austin** (10): Figure 8, Sa-Tén, Brew and Brew, Mercado Sin Nombre, Desnudo East, Flitch, Barrett's, Patika. This is the tightest cluster and holds most of the rising anchors.
4. **South and Central neighborhood shops** (13): Noble Joe, Anderson's, Mazúr, Summer Moon (South 1st), CaPhe.in, Bennu, Kyoko, Bouldin Creek Cafe. This one is more mixed.
5. **Palomino's group** (8): Palomino, Trianon, Texas Coffee Traders, Talisman, Maaribu, Praxis, Summer Moon. They may share a roaster or bean-buying theme, but that label is a guess.
6. **Small downtown shops** (6): Idlewild, Desnudo (W 6th), La Vi, Daydreamer, Sweetwaters, Cielito Lindo.
7. **Coffee plus live music** (7): Kick Butt Coffee is grouped with music venues and bars (Mohawk, Hole in the Wall, The Lost Well).

**Shops that sit between clusters:** Terrible Love, Black Fox, Jo's (South Congress), Neighbor Coffee (Burnet) and Texas Coffee Traders each draw comparisons from three clusters.

## Caveats
- **Some small clusters are mistakes in the data, not real competition:**
  - "Haraz" and "Merit" each formed a cluster made of their own branches, including some outside Austin (for example, Haraz Fishtown in Philadelphia).
  - "Cafe Trianon" looks like a different business elsewhere that happens to share the name.
- **The sample is small:** 30 starting shops with 8 comparisons each. Small neighborhood shops are probably under-represented.
- **One shop had no data:** Spokesman Coffee had no "People also search for" panel.

I can export the graph for free in GraphML for Gephi, Cypher for Neo4j, or JSON. I can also pull the closest rivals for any one shop (also free), or run a bigger sample for about $0.80–$1.50 more.

## Since this run

- Google lists a chain's other branches, some in other cities (the Haraz cluster above included a Philadelphia branch). The graph now leaves out PAS entries more than 50 km from the place listing them and reports how many in `pas_far_dropped`.
