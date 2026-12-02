/** Shared types and small helpers. */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface PasEntry {
  name?: string;
  place_id?: string | null;
  place_path?: string | null;
  category?: string | null;
  rating?: number | null;
  review_count?: number | null;
  address?: string | null;
  coordinates?: LatLng | null;
  phone?: string | null;
  website?: string | null;
  maps_url?: string | null;
}

export interface PopularTimes {
  days: { day: string; closed: boolean; hours: { hour: number; occupancy_percent: number; label?: string | null }[] }[];
  live?: { day: string; hour: number; occupancy_percent: number; label?: string | null } | null;
  time_spent?: string | null;
}

export interface Review {
  review_id?: string;
  rating?: number | null;
  text?: string | null;
  published_at?: string | null;
  relative_date?: string | null;
  owner_response?: string | null;
  owner_response_date?: string | null;
  review_url?: string | null;
}

export interface Place {
  place_id: string;
  place_path?: string | null;
  name: string;
  category?: string | null;
  categories?: string[] | null;
  rating?: number | null;
  review_count?: number | null;
  address?: string | null;
  coordinates?: LatLng | null;
  phone?: string | null;
  website?: string | null;
  maps_url?: string | null;
  opening_hours?: { schedule?: Record<string, string[]>; complete?: boolean } | null;
  gridCell?: string | null;
  people_also_search?: PasEntry[] | null;
  popular_times?: PopularTimes | null;
  reviews?: Review[] | null;
  nearby_anchor?: string | null;
  nearby_anchor_place_id?: string | null;
  nearby_anchor_coordinates?: LatLng | null;
}

export const PLACE_FIELDS = [
  "place_id",
  "place_path",
  "name",
  "category",
  "categories",
  "rating",
  "review_count",
  "address",
  "coordinates",
  "phone",
  "website",
  "maps_url",
];

export function haversineM(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(s)));
}

export function median(xs: number[]): number | null {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function round(x: number | null | undefined, digits = 2): number | null {
  if (x === null || x === undefined || !Number.isFinite(x)) return null;
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/** Deterministic PRNG (mulberry32) so community detection is repeatable. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function categoriesOf(p: { category?: string | null; categories?: string[] | null }): string[] {
  const out = new Set<string>();
  if (p.category) out.add(p.category.toLowerCase());
  for (const c of p.categories ?? []) if (c) out.add(c.toLowerCase());
  return [...out];
}

export const RENTAL_CATEGORIES = new Set(["vacation rental"]);

export function isRental(p: Place): boolean {
  return categoriesOf(p).some((c) => RENTAL_CATEGORIES.has(c));
}

/** Digits of a phone number; North American numbers lose the leading 1. */
export function normPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let d = phone.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return d.length >= 7 ? d : null;
}

/** Host without www., lowercased; null when there is no usable URL. */
export function normDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

const ADDRESS_WORDS: Record<string, string> = {
  street: "st",
  avenue: "ave",
  boulevard: "blvd",
  road: "rd",
  drive: "dr",
  lane: "ln",
  parkway: "pkwy",
  highway: "hwy",
  suite: "ste",
  north: "n",
  south: "s",
  east: "e",
  west: "w",
  "united states": "",
  usa: "",
};

export function normAddress(a: string | null | undefined): string | null {
  if (!a) return null;
  let s = a.toLowerCase().replace(/[.,#]/g, " ");
  for (const [w, r] of Object.entries(ADDRESS_WORDS)) s = s.replace(new RegExp(`\\b${w}\\b`, "g"), r);
  s = s.replace(/\b(ste|unit|apt)\s+\S+/g, " ").replace(/\s+/g, " ").trim();
  return s || null;
}

const STREET_TYPES = new Set(["st", "ave", "blvd", "rd", "dr", "ln", "way", "ct", "pl", "pkwy", "hwy", "cir", "trl", "ter", "sq", "loop", "expy", "fwy", "plz"]);

/**
 * Match key for the "number street" part of an address: house number and street
 * name, cut at the street type ("201 West 5th Street Suite 175" and "201 W 5th
 * St Ste 175" -> "201 w 5th"; "1601 South Lamar" and "1601 S Lamar Blvd" ->
 * "1601 s lamar"). Units in any style (Ste, #365, LR 160) come after the type and drop.
 */
export function streetLine(a: string | null | undefined): string | null {
  // the first comma part with a house number ("Corazón, 1000 E 5th St" -> the second)
  const part = (a ?? "").split(",").find((p) => /\d/.test(p) && !/^\s*[a-z]{2}\s+\d{5}/i.test(p));
  const n = normAddress(part);
  if (!n) return null;
  const tokens = n.split(" ");
  const start = tokens.findIndex((t) => /^\d+[a-z]?(-\d+)?$/.test(t)); // the house number
  if (start < 0) return null;
  const out = [tokens[start]];
  for (const t of tokens.slice(start + 1)) {
    if (STREET_TYPES.has(t)) break;
    out.push(t);
  }
  // no street type: drop a trailing unit number ("1717 w 6th 365")
  while (out.length > 2 && /^\d+$/.test(out[out.length - 1])) out.pop();
  return out.length > 1 ? out.join(" ") : null;
}

export function nameTokens(name: string | null | undefined): Set<string> {
  const stop = new Set(["the", "and", "of", "at", "llc", "inc", "pc", "pllc", "co", "&", "-", "|"]);
  return new Set(
    (name ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((t) => t && !stop.has(t)),
  );
}

export function nameSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const x = nameTokens(a);
  const y = nameTokens(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const t of x) if (y.has(t)) inter++;
  return inter / (x.size + y.size - inter);
}

const UNIT_MS: Record<string, number> = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 7 * 86_400_000,
  month: 30 * 86_400_000,
  year: 365 * 86_400_000,
};

/**
 * "Edited 3 weeks ago" -> the age range it stands for, in ms: [3 weeks, 4 weeks).
 * English only (the actor asks Google in English). Null when unparseable.
 */
export function relativeAge(text: string | null | undefined): { min: number; max: number } | null {
  if (!text) return null;
  const s = text.toLowerCase().replace(/^edited\s+/, "").trim();
  if (s === "just now" || s === "now") return { min: 0, max: UNIT_MS.minute };
  if (s === "yesterday") return { min: UNIT_MS.day, max: 2 * UNIT_MS.day };
  const m = s.match(/^(a|an|one|\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/);
  if (!m) return null;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : 1;
  const unit = UNIT_MS[m[2]];
  return { min: n * unit, max: (n + 1) * unit };
}

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function toMinutes(h: string, m: string | undefined, ap: string): number {
  let hour = Number(h) % 12;
  if (ap.toLowerCase().startsWith("p")) hour += 12;
  return hour * 60 + Number(m ?? 0);
}

/**
 * Opening intervals per weekday (minutes since midnight; an interval past
 * midnight ends after 1440). Understands "9 AM-6 PM", "9:30 AM–1 PM",
 * "11 AM-2 AM", "Open 24 hours", "Closed".
 */
export function openingIntervals(schedule: Record<string, string[]> | undefined | null): Map<string, [number, number][]> {
  const out = new Map<string, [number, number][]>();
  for (const [day, ranges] of Object.entries(schedule ?? {})) {
    const key = day.toLowerCase();
    const list: [number, number][] = [];
    for (const r of ranges ?? []) {
      // "8 AM–5 PM", "8 am–5 pm", "8 a.m.–5 p.m.", "8.00 am–5.00 pm" (en-GB style)
      const s = r
        .replace(/ | /g, " ")
        .replace(/([ap])\.m\./gi, "$1m")
        .replace(/\b(\d{1,2})\.(\d{2})\b/g, "$1:$2")
        .trim();
      if (/open 24 hours/i.test(s)) {
        list.push([0, 1440]);
        continue;
      }
      const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*([AP]M)?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?\s*([AP]M)/i);
      if (!m) continue;
      const endAp = m[6];
      const start = toMinutes(m[1], m[2], m[3] ?? endAp);
      let end = toMinutes(m[4], m[5], endAp);
      if (end <= start) end += 1440;
      list.push([start, end]);
    }
    out.set(key, list);
  }
  return out;
}

/** Is the place open at `minute` (since midnight) on any of `days` (default: any day)? */
export function openAt(p: Place, minute: number, days?: string[]): boolean | null {
  const iv = openingIntervals(p.opening_hours?.schedule);
  if (!iv.size) return null;
  const want = (days?.length ? days : DAY_NAMES).map((d) => d.toLowerCase());
  for (const day of want) {
    const prev = DAY_NAMES[(DAY_NAMES.indexOf(day) + 6) % 7];
    if ((iv.get(day) ?? []).some(([a, b]) => minute >= a && minute < b)) return true;
    if ((iv.get(prev) ?? []).some(([, b]) => b > 1440 && minute < b - 1440)) return true;
  }
  return false;
}

export function compactPlace(p: Place | PasEntry): Record<string, unknown> {
  return {
    place_id: p.place_id,
    name: p.name,
    category: p.category,
    rating: p.rating ?? null,
    review_count: p.review_count ?? null,
    address: p.address ?? null,
    phone: p.phone ?? null,
    website: p.website ?? null,
    maps_url: p.maps_url ?? null,
  };
}
