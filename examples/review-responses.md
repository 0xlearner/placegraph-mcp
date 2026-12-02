# Review owner-response tracking: two Austin businesses

Use case: **reputation monitoring with owner-response tracking**. Run on 2026-12-02 in Claude Code (headless, Claude Opus 5.5) with placegraph-mcp as the only MCP server. The prompt doesn't name any tool.

## Prompt

> How fast do the owners of these two places reply to Google reviews: Jiffy Lube at 1806 E Riverside Dr, Austin TX, and Torchy's Tacos on South Congress, Austin? Look at their latest 30 reviews each.

## What Claude called

1. `review_responses` {"places": ["Jiffy Lube, 1806 E Riverside Dr, Austin, TX", "Torchy's Tacos South Congress, Austin, TX"], "reviews_per_place": 30}

About 1 min end to end. Apify cost: **$0.018**.

## Answer

Both owners reply quickly whenever the reply time can be measured. Every measurable reply came within a week, and most came the same day. The catch is that Google only shows reply times in rough terms like "3 weeks ago", so most replies couldn't be timed exactly. That's especially true at Torchy's.

| | **Jiffy Lube** (1806 E Riverside Dr) | **Torchy's Tacos** (1822 S Congress Ave) |
|---|---|---|
| Dates of the 30 reviews | Nov 21 – Dec 1, 2026 (11 days) | Sep 26 – Nov 25, 2026 (about 2 months) |
| Reviews with an owner reply | 20 of 30 (67%) | 30 of 30 (100%) |
| Low-rated reviews (3★ or below) with a reply | 3 of 3 | 9 of 9 |
| **Same-day replies** | 8 | 4 |
| Replies within a week | 1 | 0 |
| Replies after more than a week | 0 | 0 |
| Replies whose timing couldn't be pinned down | 11 | 26 |

**What this means**
- **Jiffy Lube** replies to about two out of three reviews. It answered all of the negative ones, so the ones it skips are positive. Of the 9 replies that could be timed, 8 came the same day. This location gets a lot of reviews (30 in 11 days), and it keeps up with them quickly.
- **Torchy's Tacos** replies to every review. Only 4 of its 30 replies could be timed, and all 4 were same-day. Its reviews are spread over two months, and Google's labels get vaguer the older a reply is, so the other 26 couldn't be timed. Those 4 suggest Torchy's replies fast, but they're too few to be sure.
- Neither place has any unanswered low-rated reviews.

One more caveat: if an owner edits a reply, Google counts the time from the edit. So some replies may actually have been posted even sooner than these numbers show.

The data pull cost $0.018 on your Apify account.
