/**
 * Owner-response tracking. Google gives the review's time exactly but the
 * response's only as "3 weeks ago" at crawl time, so latency is a range and is
 * reported in buckets; a range that spans two buckets is "uncertain".
 */

import { compactPlace, relativeAge, round, type Place, type Review } from "./util.js";

const DAY = 86_400_000;

export type Bucket = "same_day" | "within_week" | "within_month" | "later" | "uncertain";

function bucketOf(ms: number): Exclude<Bucket, "uncertain"> {
  if (ms < DAY) return "same_day";
  if (ms < 7 * DAY) return "within_week";
  if (ms < 30 * DAY) return "within_month";
  return "later";
}

/** Latency range [min, max] in ms for one answered review, or null. */
export function latencyRange(r: Review, crawledAt: number): [number, number] | null {
  if (!r.owner_response || !r.published_at) return null;
  const age = relativeAge(r.owner_response_date);
  const published = Date.parse(r.published_at);
  if (!age || !Number.isFinite(published)) return null;
  // the response was written between crawl - age.max and crawl - age.min
  const lo = Math.max(0, crawledAt - age.max - published);
  const hi = Math.max(0, crawledAt - age.min - published);
  return [lo, hi];
}

export function latencyBucket(r: Review, crawledAt: number): Bucket | null {
  const range = latencyRange(r, crawledAt);
  if (!range) return null;
  const a = bucketOf(range[0]);
  const b = bucketOf(Math.max(range[0], range[1] - 1));
  return a === b ? a : "uncertain";
}

export function locationReport(p: Place, crawledAt: number, opts: { lowStars?: number; flagLimit?: number } = {}) {
  const low = opts.lowStars ?? 3;
  const reviews = p.reviews ?? [];
  const answered = reviews.filter((r) => r.owner_response);
  const lowRated = reviews.filter((r) => (r.rating ?? 5) <= low);
  const lowAnswered = lowRated.filter((r) => r.owner_response);
  const buckets: Record<Bucket | "unknown", number> = {
    same_day: 0,
    within_week: 0,
    within_month: 0,
    later: 0,
    uncertain: 0,
    unknown: 0,
  };
  for (const r of answered) buckets[latencyBucket(r, crawledAt) ?? "unknown"]++;
  const known = answered.length - buckets.unknown - buckets.uncertain;
  const flagged = lowRated
    .filter((r) => !r.owner_response)
    .sort((a, b) => (a.rating ?? 0) - (b.rating ?? 0) || Date.parse(b.published_at ?? "") - Date.parse(a.published_at ?? ""))
    .slice(0, opts.flagLimit ?? 5)
    .map((r) => ({
      rating: r.rating,
      published_at: r.published_at,
      text: r.text ? (r.text.length > 240 ? `${r.text.slice(0, 240)}…` : r.text) : null,
      review_url: r.review_url ?? null,
    }));
  const times = reviews.map((r) => Date.parse(r.published_at ?? "")).filter(Number.isFinite);
  return {
    place: compactPlace(p),
    reviews_read: reviews.length,
    period: times.length
      ? { from: new Date(Math.min(...times)).toISOString().slice(0, 10), to: new Date(Math.max(...times)).toISOString().slice(0, 10) }
      : null,
    reply_rate: reviews.length ? round(answered.length / reviews.length, 3) : null,
    low_rated: lowRated.length,
    low_rated_reply_rate: lowRated.length ? round(lowAnswered.length / lowRated.length, 3) : null,
    latency: buckets,
    replied_within_week_share: known ? round((buckets.same_day + buckets.within_week) / known, 3) : null,
    unanswered_low_rated: lowRated.length - lowAnswered.length,
    flagged,
  };
}

export function rollup(reports: ReturnType<typeof locationReport>[]) {
  const ranked = [...reports].sort((a, b) => (a.reply_rate ?? 1) - (b.reply_rate ?? 1));
  const total = reports.reduce((s, r) => s + r.reviews_read, 0);
  const answered = reports.reduce((s, r) => s + Math.round((r.reply_rate ?? 0) * r.reviews_read), 0);
  return {
    locations: reports.length,
    reviews_read: total,
    overall_reply_rate: total ? round(answered / total, 3) : null,
    lowest_reply_rate: ranked.slice(0, 3).map((r) => ({ name: r.place.name, address: r.place.address, reply_rate: r.reply_rate })),
    most_unanswered_low_rated: [...reports]
      .sort((a, b) => b.unanswered_low_rated - a.unanswered_low_rated)
      .slice(0, 3)
      .map((r) => ({ name: r.place.name, address: r.place.address, unanswered_low_rated: r.unanswered_low_rated })),
  };
}
