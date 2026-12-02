# Territory leads with competitor context: Austin dentists

Use case: **territory lead generation**. Run on 2026-12-02 in Claude Code (headless, Claude Opus 5.5) with placegraph-mcp as the only MCP server. The prompt doesn't name any tool.

## Prompt

> I sell patient-review software to dental practices. Find me the 5 best dentist prospects in central Austin, TX (about 3 km around downtown): practices whose ratings lag their local competitors. Keep it cheap, under $1.

## What Claude called

1. `territory_leads` {"query": "dentist", "location": "30.2672,-97.7431", "radius_km": 3, "cell_km": 1.5, "max_cells": 16, "max_places": 150, "max_cost_usd": 0.5}
1. `job_status` (x2, polling)
1. `find_places` {"max_rating": 4.7, "sort": "rating", "limit": 30}

About 5 min end to end. Apify cost: **$0.16**.

## Answer

I found 5 prospects for **$0.16**, well under your $1 limit. I searched a grid about 3 km around downtown Austin and found 56 places tagged as dental. The comparison point is the local competition: the median Google rating is **4.9**, and 33 of the 47 rated places are at 4.8 or higher. In this market, a 4.5 is well behind.

I left out places that aren't practices you could sell to: the State Board of Dental Examiners (1.8), a dental consulting firm (3.9), and the CommUnityCare public health clinics (2.6 and 3.7).

| # | Practice | Rating (reviews) | Why they're a prospect | Phone |
|---|---|---|---|---|
| 1 | **Access Dental**, 1923 E 7th St | **3.9** (322) | Lowest-rated real practice in the area, a full point below the median, with plenty of reviews. Part of the Access Dental Clinics chain, so the decision may be made at head office. | 512-236-9300 |
| 2 | **Stevan A Koprivnik DDS PC**, 1717 W 6th St | **4.2** (10) | Low rating, only 10 reviews and no website. A small independent practice that clearly isn't managing its online presence. | 512-320-8060 |
| 3 | **Sunny Days Dental**, 1154 Lydia St | **4.4** (127) | Independent and half a point below the median. Enough reviews that the low score is hurting them. | 512-539-0093 |
| 4 | **Swish Dental Downtown**, 201 W 5th St | **4.5** (998) | Busiest practice by review count, but below 4.8 competitors on the same blocks. Its sister location (East 4th, 4.7) also lags, so this could be a deal covering more than one location. | 512-713-1099 |
| 5 | **Aloha Dental**, 1614 E Riverside Dr | **4.6** (711) | High volume and 3 locations on the same website, so another chance at a deal covering several locations. | 512-707-7300 |

**Alternates:**
- **Althea Eggleston DDS** (4.6, 66 reviews, 512-322-0010) is a good small independent.
- **Dr. Trent M. Smith DDS** (4.6, only 10 reviews) would suit you if you also sell help getting more reviews.

**What "local competitors" means here:** I compared each practice to all the dentists in the area, not to the specific practices Google shows next to it in "People also search for". I can check that head-to-head for these 5 for about $0.17 (about $0.33 total). Want me to run it?

## Since this run

- In an earlier run of this prompt, Claude skipped `enrich_leads` because the result only priced 20 leads ($0.66). The result now quotes `enrich_cost_usd` per lead plus a fixed part; this run priced 5 leads (~$0.17) and offered it.
- Before actor build 0.2.5 the grid also returned (and charged) places outside the radius: the earlier run paid for 200 places, 53 of them inside 3 km.
