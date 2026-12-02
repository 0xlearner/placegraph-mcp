# Entity resolution: matching a CRM export to Google Maps

Use case: **entity resolution / nexus table**. Run on 2026-12-02 in Claude Code (headless, Claude Opus 5.5) with placegraph-mcp as the only MCP server. The prompt doesn't name any tool.

## Prompt

> Here's an export from my CRM of dental practices in central Austin, TX. Match each row to its Google Maps listing and tell me which matches are certain, which need a human to check, and which practices aren't on Google Maps at all. Keep it under $1.
>
> company,phone,website,address
> Swish Dental,512.713.1099,swishsmiles.com,201 West 5th Street Suite 175
> Toothbar Austin,,toothbar.com,211 Walter Seaholm Dr
> Breeze Dental,,breezeoralcare.com,1601 South Lamar
> West Austin Dental Associates,(512) 320-8060,,1717 W 6th St #365
> Sunny Days Family Dental,512-539-0093,,
> Dr Kenneth Schaefer,,nuecesdental.com,1605 Nueces
> Aloha Dental Riverside,,,1614 E Riverside Dr
> Lone Star Smile Studio,512-555-0142,lonestarsmilestudio.com,812 Congress Ave

## What Claude called

1. `territory_leads` {"query": "dentist", "location": "30.2705,-97.7495", "radius_km": 3, "cell_km": 1, "max_places": 200, "max_cost_usd": 0.9}
1. `job_status` (x4, polling)
1. `match_entities` {"rows": "[8 CRM rows]"}
1. `find_places` {"text": "Schaefer"}
1. `find_places` {"text": "Riverside"}
1. `find_places` {"text": "Congress"}
1. `territory_leads` {"query": "dentist", "location": "30.2450,-97.7300", "radius_km": 1, "cell_km": 1, "max_cells": 4, "max_places": 60, "max_cost_usd": 0.2}

About 11 min end to end. Apify cost: **$0.23**.

## Answer

I matched 7 of your 8 practices to a Google Maps listing. One match needs a person to pick between two listings, and one practice isn't on Google Maps. Total cost was **$0.23**.

### Certain (6)
| CRM row | Google Maps listing | Why it's certain |
|---|---|---|
| Swish Dental | **Swish Dental Downtown**, 201 W 5th St Ste 175 | Phone, website, address and name all match |
| Sunny Days Family Dental | **Sunny Days Dental**, 1154 Lydia St #100 | Phone matches and the name is close. Your CRM has no address for this one, so you could add it. |
| Dr Kenneth Schaefer | **Dr. Kenneth Schaefer DDS**, 1605 Nueces St | Website, name and address match |
| Toothbar Austin | **Toothbar**, 211 Walter Seaholm Dr LR 160 | Website and street address match. The matching tool rated it only "ambiguous", but the address settles it. |
| Breeze Dental | **Breeze Dental**, 1601 S Lamar Blvd | breezeoralcare.com has two listings, and your address picks this one over the second at 1300 E 5th St. Your CRM may be missing that second location. |
| Aloha Dental Riverside | **Aloha Dental**, 1614 E Riverside Dr | Exact address and name. aloha-dental.com covers 3 listings, but this is the only one at your address. |

### A person should check (1)
- **West Austin Dental Associates.** Two listings share your phone number and suite (1717 W 6th St Ste 365): **West Austin Dental**, the practice's own listing, and **Stevan A Koprivnik DDS PC**, which looks like a dentist's personal listing. The practice listing is probably the one you want. If your CRM tracks individual dentists, though, the other could be correct.

### Not on Google Maps (1)
- **Lone Star Smile Studio.** Nothing in the search matched its phone, website, name or 812 Congress Ave. Its phone number, 512-555-0142, is in the 555-01xx range that's reserved for fictional use, so this row is probably fake or test data, not a real practice without a listing. I'd look at where it came from in your CRM.

**How I did it:** I collected every dentist listing within 3 km of downtown (64 places, $0.20) and matched your rows against them. Aloha's address turned out to be just outside that radius, so I ran a second, smaller search around Riverside ($0.03) to confirm it before calling it missing.

## Since this run

- `match_entities` rated Toothbar only ambiguous because the listing's unit (`LR 160`) was part of the street key. Street keys are now house number + street name (units in any style, and a missing `Blvd`/`St`, no longer matter); on the same data the tool now returns 6 certain matches, West Austin Dental decided by name between the two listings sharing its phone and suite.
- The CRM rows are a made-up sample (the last one is fictional; its 555-01xx number is reserved for fiction).
