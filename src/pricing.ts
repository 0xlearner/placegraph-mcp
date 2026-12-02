/** Cost estimates from the actor's pay-per-event prices (upper bounds). */

import type { Apify } from "./apify.js";

/** Used when the live price list can't be read. */
export const FALLBACK_PRICES: Record<string, number> = {
  "apify-actor-start": 0.001, // per GB of run memory
  place_scraped: 0.002,
  review_scraped: 0.0005,
  pas_place_scraped: 0.003,
  grid_cell_searched: 0.003,
  route_scraped: 0.005,
  popular_times_scraped: 0.002,
  search_session_started: 0.02,
};

let cached: { at: number; prices: Record<string, number> } | undefined;

export async function prices(apify: Apify): Promise<Record<string, number>> {
  if (cached && Date.now() - cached.at < 3_600_000) return cached.prices;
  try {
    const live = await apify.prices();
    if (Object.keys(live).length) {
      cached = { at: Date.now(), prices: { ...FALLBACK_PRICES, ...live } };
      return cached.prices;
    }
  } catch {
    // fall back below
  }
  return FALLBACK_PRICES;
}

export type EventCounts = Record<string, number>;

export function cost(counts: EventCounts, p: Record<string, number>): number {
  let usd = 0;
  for (const [event, n] of Object.entries(counts)) usd += (p[event] ?? 0) * n;
  return Math.round(usd * 10_000) / 10_000;
}

/** Start events for one run of `memoryMb` (charged per GB, at least one). */
export function starts(memoryMb: number): number {
  return Math.max(1, Math.ceil(memoryMb / 1024));
}

export function merge(...all: EventCounts[]): EventCounts {
  const out: EventCounts = {};
  for (const c of all) for (const [k, v] of Object.entries(c)) out[k] = (out[k] ?? 0) + v;
  return out;
}
