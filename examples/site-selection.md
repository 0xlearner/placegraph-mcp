# Footfall-aware site selection: two gym locations

Use case: **site selection**. Run on 2026-12-02 in Claude Code (headless, Claude Opus 5.5) with placegraph-mcp as the only MCP server. The prompt doesn't name any tool.

## Prompt

> I'm thinking about opening a gym in Austin, TX. I'm choosing between 1100 S Lamar Blvd (78704) and 2900 N Lamar Blvd (78705). Which location has less competition and when are the gyms around each one busiest? Keep spend under $1.

## What Claude called

1. `site_selection` {"candidates": ["1100 S Lamar Blvd, Austin, TX 78704", "2900 N Lamar Blvd, Austin, TX 78705"], "category": "gym", "max_cost_usd": 1}
1. `job_status` (x2, polling)

About 5 min end to end. Apify cost: **$0.32**.

## Answer

**2900 N Lamar (78705) has less competition.** The whole run cost $0.32, well under your $1 cap.

| | 1100 S Lamar (78704) | 2900 N Lamar (78705) |
|---|---|---|
| Gyms within 500 m | **3** | **0** |
| Gyms within 1 km | 3 | 2 |
| Gyms within 2 km | 10 | 12 |
| Saturation index (how full nearby gyms are on average, 0–100) | **50.9** | **39.5** |
| Median rating of nearby gyms | 4.85 | 4.7 |
| Peak busyness (Mon 6pm) | 94 | 76 |

**Why 2900 N Lamar comes out ahead**
- **No gym within 500 m.** At 1100 S Lamar, three gyms sit within 300 m: Life Time (278 m), Forge Strength (234 m) and Mōtiv Fitness (291 m).
- **Its 2 km count is less crowded than it looks.** Several of the 12 aren't real competitors:
  - Gregory Gym, the UT Rec Sports Center and Anna Hiss Gymnasium are University of Texas facilities, mostly for students.
  - Ramsey Park, Pease Park and the "Outdoor Gym" are free outdoor calisthenics areas.
  - That leaves the nearest paying competitors as 30 Minute Hit (641 m), Gym Elite (931 m), GoddessFit, Community Strength and Hyde Park Gym (1.6 km).
- **Nearby gyms are less full.** 39.5 vs 50.9 suggests less fight over the same members.
- **The competitors near South Lamar are strong.** They include two Life Times, Equinox, the Townlake YMCA (1,234 reviews), SoLa CrossFit and HEAT Bootcamp, rated 4.85 at the median. The one weak spot there is Equinox at 3.2 stars, which may mean unhappy members you could win over.

**When nearby gyms are busiest**
- **1100 S Lamar:** weekday evenings, especially Monday:
  - Monday 6pm (94), Monday 5pm (85), Wednesday 6pm (83), Tuesday 6pm (81), Monday 7pm (80)
  - Life Time's peak is Wednesday 5pm. When the data was pulled on a Wednesday at 1pm, it was already at 82% of peak, so midday is busy there too.
- **2900 N Lamar:** the same evening pattern but less intense:
  - Monday 6pm (76), Monday 5pm (69), Tuesday 6pm (67), Monday 7pm (66), Thursday 6pm (66)
  - A few places peak at other times. The UT Rec Center and [solidcore] peak at Wednesday noon, Gym Elite at Sunday 9am, and Community Strength at Saturday noon. That points to student and weekend demand.

**Things to keep in mind**
- **Popular-times data is partial.** Google shows busyness data for only about 60% of the gyms found, so small studios are under-represented.
- **The search was limited.** It covered about 20 Google results per address, used straight-line distances, and dropped equipment-rental listings.
- **The neighborhoods differ.** 78705 is mostly UT students, who have free campus gyms and less money to spend. 78704 is wealthier but crowded with gyms. Lower competition at North Lamar is a clear advantage, but it may also reflect lower demand.

If you want to dig further, I can add walking times to each competitor or pull reviews for Equinox and Life Time to see what members complain about. Both reuse this data at no extra cost.

## Since this run

- The closing offer says walking times and reviews cost nothing extra; they start new runs (about $0.006 per route, $0.05 per place at 100 reviews). The site-selection result now lists its follow-ups with their prices in `next`.
