/**
 * The parsers on real listings from 33 countries (2026-12-03 probe: one city per
 * country, exits in that country; review and reply text removed).
 */
import { describe, expect, it } from "vitest";

import { matchRows } from "../src/match.js";
import { normPhone, openingIntervals, phoneDigits, relativeAge, streetLine, type Place } from "../src/util.js";
import { fixture } from "./helpers.js";

const world = fixture<Record<string, Place[]>>("world");
const countries = Object.keys(world);

describe("33 countries", () => {
  it("has every country", () => {
    expect(countries.length).toBe(33);
  });

  it.each(countries)("%s: opening hours parse", (cc) => {
    for (const p of world[cc]) {
      const sched = p.opening_hours?.schedule ?? {};
      const parsed = openingIntervals(sched);
      for (const [day, ranges] of Object.entries(sched)) {
        const real = (ranges ?? []).filter((r) => !/^closed$/i.test(r.trim()));
        expect(parsed.get(day.toLowerCase())?.length ?? 0, `${cc} ${p.name} ${day}: ${real.join(" / ")}`).toBe(real.length);
      }
    }
  });

  it.each(countries)("%s: review dates and reply dates parse", (cc) => {
    for (const p of world[cc]) {
      for (const v of p.reviews ?? []) {
        expect(relativeAge(v.relative_date), `${cc}: ${v.relative_date}`).not.toBeNull();
        if (v.owner_response_date) expect(relativeAge(v.owner_response_date), `${cc}: ${v.owner_response_date}`).not.toBeNull();
      }
    }
  });

  it.each(countries)("%s: a listing's phone matches itself in international form", (cc) => {
    for (const p of world[cc].filter((x) => x.phone)) {
      expect(phoneDigits(p.phone), `${cc}: ${p.phone}`).not.toBeNull();
      // the same number written as from abroad (country code, trunk zero dropped)
      const intl = `+99 ${phoneDigits(p.phone)}`;
      expect(normPhone(intl)).toBe(normPhone(p.phone));
    }
  });

  it("keys most street addresses", () => {
    const all = countries.flatMap((cc) => world[cc].filter((p) => p.address));
    const keyed = all.filter((p) => streetLine(p.address));
    expect(keyed.length / all.length).toBeGreaterThan(0.75);
  });

  it("matches names in any script by name alone (Hebrew, Bengali, Hangul, Greek, Cyrillic, Thai)", () => {
    const nonLatin = countries.flatMap((cc) => world[cc].filter((p) => /[^\u0000-\u024F\s\d\p{P}\p{S}]/u.test(p.name ?? "")).map((p) => ({ cc, p })));
    expect(nonLatin.length).toBeGreaterThan(5);
    for (const { cc, p } of nonLatin) {
      const { results } = matchRows(world[cc], [{ name: p.name }]);
      expect(results[0].status, `${cc} ${p.name}`).not.toBe("unmatched");
    }
  });

  it.each(countries)("%s: a CRM row made from a listing matches it", (cc) => {
    const places = world[cc];
    const p = places.find((x) => x.phone || x.website)!;
    const { results } = matchRows(places, [{ name: p.name, phone: p.phone ?? undefined, website: p.website ?? undefined, address: p.address ?? undefined }]);
    expect(results[0].status, `${cc} ${p.name}`).toBe("matched");
    expect(results[0].place_id).toBe(p.place_id);
  });
});
