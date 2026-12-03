# Coverage by country

Measured on 2026-12-03: one run per country, 10 restaurants in a major city, the exit in that country (China: a US exit), English (`language: en`). Percentages are the share of the 10 places that had the field. They describe what Google shows there, so they vary by category and by day; treat them as a guide, not a guarantee.

What worked in every country: search, place details, opening hours (all parsed), English review dates (all parsed), and CRM matching on phone, website and name. Street-address matching works where addresses have house numbers (most countries; Kenya, the Gulf and much of India often don't).

| Country | City | Phone | Website | Full hours | Reviews | Popular times | People also search for | Notes |
|---|---|---|---|---|---|---|---|---|
| **Americas** | | | | | | | | |
| United States | New York, NY | 100% | 100% | 100% | 100% | 90% | 100% | Google Search sessions fail in stretches on US exits (2 of 4 runs that day) |
| Mexico | Mexico City | 100% | 100% | 100% | 100% | 80% | 70% |  |
| Brazil | São Paulo | 100% | 80% | 100% | 100% | 90% | 60% | reviews through a second exit pool (Google refuses Brazilian exits) |
| Argentina | Buenos Aires | 90% | 60% | 80% | 10% | 50% | 40% | reviews refused from Argentine exits; the fallback added after this run covers it (not re-measured) |
| **Europe** | | | | | | | | |
| United Kingdom | London | 100% | 90% | 100% | 100% | 60% | 80% |  |
| Germany | Berlin | 100% | 100% | 100% | 100% | 90% | 80% |  |
| France | Paris | 90% | 90% | 100% | 100% | 70% | 90% |  |
| Spain | Madrid | 90% | 90% | 90% | 100% | 60% | 50% |  |
| Poland | Warsaw | 100% | 100% | 100% | 100% | 80% | 40% |  |
| Greece | Athens | 100% | 80% | 100% | 100% | 80% | 80% |  |
| Iceland | Reykjavik | 100% | 100% | 100% | 100% | 100% | 80% |  |
| Malta | Valletta | 90% | 80% | 90% | 100% | 80% | 70% |  |
| Russia | Moscow | 100% | 90% | 90% | 100% | 90% | 70% |  |
| Turkey | Istanbul | 100% | 90% | 100% | 100% | 100% | 60% |  |
| **Middle East & Africa** | | | | | | | | |
| Israel | Tel Aviv | 100% | 70% | 100% | 100% | 60% | 50% |  |
| Egypt | Cairo | 100% | 80% | 100% | 100% | 100% | 80% |  |
| Saudi Arabia | Riyadh | 70% | 30% | 100% | 100% | 70% | 30% | few websites |
| United Arab Emirates | Dubai | 100% | 50% | 100% | 100% | 90% | 50% |  |
| Nigeria | Lagos | 90% | 80% | 80% | 100% | 60% | 70% |  |
| Kenya | Nairobi | 100% | 80% | 100% | 100% | 70% | 90% |  |
| South Africa | Johannesburg | 100% | 80% | 100% | 100% | 90% | 80% |  |
| **Asia & Pacific** | | | | | | | | |
| Pakistan | Karachi | 100% | 90% | 100% | 100% | 90% | 60% |  |
| India | Mumbai | 90% | 20% | 100% | 100% | 100% | 80% | few websites |
| Bangladesh | Dhaka | 90% | 50% | 100% | 100% | 60% | 20% | few PAS |
| Thailand | Bangkok | 100% | 80% | 100% | 100% | 70% | 80% |  |
| Vietnam | Ho Chi Minh City | 100% | 90% | 100% | 100% | 90% | 60% |  |
| Indonesia | Jakarta | 100% | 70% | 100% | 100% | 80% | 50% |  |
| China | Shanghai | 80% | 20% | 50% | 100% | 40% | 20% | Google is unreachable from Chinese exits; measured through a US exit |
| Japan | Tokyo | 100% | 100% | 100% | 100% | 20% | 60% | Google has popular times for few places |
| South Korea | Seoul | 100% | 60% | 90% | 100% | 40% | 10% | few places have People Also Search For |
| Australia | Sydney | 100% | 100% | 100% | 100% | 80% | 100% |  |
| New Zealand | Auckland | 90% | 100% | 100% | 100% | 50% | 70% |  |
| Fiji | Suva | 100% | 20% | 90% | 90% | 60% | 10% | few websites and PAS |

## Not covered

Iran, North Korea, Cuba, Syria and Crimea are left out on purpose (sanctions; Google's and Apify's terms).

## Locations

Give a city with its region or country when the name is ambiguous ("Springfield, IL", "Córdoba, Spain"), or `lat,lng`. An ambiguous name is reported as an error rather than guessed.

## Phones

Google formats a phone number for the viewer's country (national format from inside it, international from abroad), so the same listing's phone can differ between runs. Matching compares the trailing digits, so `030 20619795`, `+49 30 20619795` and `(030) 2061-9795` all match.

A weekly job (`.github/workflows/country-check.yml`) runs one small search in five countries, rotating through every covered country.
