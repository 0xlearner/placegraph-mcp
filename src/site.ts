/** Site selection: the trade area around each candidate, from Google's busyness data. */

import { haversineM, isRental, median, round, type LatLng, type Place } from "./util.js";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export interface Competitor {
  place_id: string;
  name: string;
  category: string | null;
  rating: number | null;
  review_count: number | null;
  distance_m: number | null;
  has_popular_times: boolean;
  peak: { day: string; hour: number; occupancy_percent: number } | null;
  weekly_mean_occupancy: number | null; // mean over open hours
  time_spent: string | null;
  live: { day: string; hour: number; occupancy_percent: number } | null;
}

function competitor(p: Place, anchor: LatLng | null): Competitor {
  const pt = p.popular_times;
  const hours = (pt?.days ?? []).flatMap((d) => d.hours.map((h) => ({ day: d.day, ...h })));
  const open = hours.filter((h) => h.occupancy_percent > 0);
  const peak = open.reduce<(typeof open)[number] | null>((best, h) => (!best || h.occupancy_percent > best.occupancy_percent ? h : best), null);
  return {
    place_id: p.place_id,
    name: p.name,
    category: p.category ?? null,
    rating: p.rating ?? null,
    review_count: p.review_count ?? null,
    distance_m: anchor && p.coordinates ? haversineM(anchor, p.coordinates) : null,
    has_popular_times: hours.length > 0,
    peak: peak ? { day: peak.day, hour: peak.hour, occupancy_percent: peak.occupancy_percent } : null,
    weekly_mean_occupancy: open.length ? round(open.reduce((s, h) => s + h.occupancy_percent, 0) / open.length, 1) : null,
    time_spent: pt?.time_spent ?? null,
    live: pt?.live ? { day: pt.live.day, hour: pt.live.hour, occupancy_percent: pt.live.occupancy_percent } : null,
  };
}

/** Review-weighted mean occupancy per day and hour across competitors with popular times. */
export function busynessCurve(places: Place[]): { day: string; hours: { hour: number; occupancy: number }[] }[] {
  const sums = new Map<string, { w: number; s: number }>();
  for (const p of places) {
    const w = Math.max(1, Math.log10(1 + (p.review_count ?? 0)));
    for (const d of p.popular_times?.days ?? []) {
      for (const h of d.hours) {
        const k = `${d.day}|${h.hour}`;
        const cur = sums.get(k) ?? { w: 0, s: 0 };
        cur.w += w;
        cur.s += w * h.occupancy_percent;
        sums.set(k, cur);
      }
    }
  }
  return DAYS.map((day) => ({
    day,
    hours: [...sums.entries()]
      .filter(([k]) => k.startsWith(`${day}|`))
      .map(([k, v]) => ({ hour: Number(k.split("|")[1]), occupancy: Math.round(v.s / v.w) }))
      .sort((a, b) => a.hour - b.hour),
  })).filter((d) => d.hours.length);
}

export function candidateReport(label: string, rows: Place[], opts: { radiiM?: number[]; maxDistanceM?: number } = {}) {
  const radii = opts.radiiM ?? [500, 1000, 2000];
  const maxD = opts.maxDistanceM ?? Infinity;
  const anchor = rows.find((r) => r.nearby_anchor_coordinates)?.nearby_anchor_coordinates ?? null;
  const rentals = rows.filter(isRental);
  const near = (p: Place) => !anchor || !p.coordinates || haversineM(anchor, p.coordinates) <= maxD;
  const all = rows.filter((r) => !isRental(r));
  const places = all.filter(near);
  const comps = places.map((p) => competitor(p, anchor)).sort((a, b) => (a.distance_m ?? 1e12) - (b.distance_m ?? 1e12));
  const withPt = places.filter((p) => (p.popular_times?.days ?? []).length);
  const curve = busynessCurve(withPt);
  const slots = curve.flatMap((d) => d.hours.map((h) => ({ day: d.day, ...h })));
  const busiest = [...slots].sort((a, b) => b.occupancy - a.occupancy).slice(0, 5);
  const means = comps.map((c) => c.weekly_mean_occupancy ?? NaN);
  return {
    candidate: label,
    anchor: anchor ? { name: rows[0]?.nearby_anchor ?? null, coordinates: anchor } : null,
    competitors_found: comps.length,
    beyond_radius: all.length - places.length,
    rentals_dropped: rentals.length,
    within: Object.fromEntries(radii.map((r) => [`${r}m`, comps.filter((c) => c.distance_m !== null && c.distance_m <= r).length])),
    popular_times_coverage: comps.length ? round(withPt.length / comps.length, 2) : null,
    // the trade area's typical busyness: median of competitors' mean occupancy over open hours
    saturation_index: round(median(means), 1),
    median_rating: round(median(comps.map((c) => c.rating ?? NaN)), 2),
    total_reviews: comps.reduce((s, c) => s + (c.review_count ?? 0), 0),
    busiest_slots: busiest,
    competitors: comps,
    busyness_curve: curve,
  };
}

export function overlap(reports: { candidate: string; competitors: { place_id: string; name: string }[] }[]) {
  const out: { a: string; b: string; shared: { place_id: string; name: string }[] }[] = [];
  for (let i = 0; i < reports.length; i++) {
    for (let j = i + 1; j < reports.length; j++) {
      const ids = new Set(reports[j].competitors.map((c) => c.place_id));
      const shared = reports[i].competitors.filter((c) => ids.has(c.place_id)).map((c) => ({ place_id: c.place_id, name: c.name }));
      out.push({ a: reports[i].candidate, b: reports[j].candidate, shared });
    }
  }
  return out;
}

/** Nearest competitors of a candidate, for walking routes. */
export function nearest(rows: Place[], n: number): Place[] {
  const anchor = rows.find((r) => r.nearby_anchor_coordinates)?.nearby_anchor_coordinates;
  return rows
    .filter((r) => !isRental(r) && r.coordinates)
    .map((r) => ({ r, d: anchor ? haversineM(anchor, r.coordinates!) : 0 }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map((x) => x.r);
}
