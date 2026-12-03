/**
 * Entity resolution: join CRM rows to Maps places on place id, phone, website
 * domain, street address and name. A phone or domain shared by several places
 * (a practice's dentists, a chain's branches) is a hint, not a match.
 */

import { jaccard, nameSimilarity, nameTokens, normDomain, normPhone, phoneDigits, phonesMatch, streetLine, type Place } from "./util.js";

export interface CrmRow {
  id?: string;
  name?: string;
  phone?: string;
  website?: string;
  address?: string;
  place_id?: string;
}

export interface MatchResult {
  crm_id: string;
  status: "matched" | "ambiguous" | "unmatched";
  place_id?: string;
  place_name?: string;
  key?: string; // which key decided it
  confidence?: number;
  candidates?: { place_id: string; name: string; address: string | null; why: string[] }[];
  reason?: string;
}

function index<K>(places: Place[], key: (p: Place) => K | null): Map<K, Place[]> {
  const m = new Map<K, Place[]>();
  for (const p of places) {
    const k = key(p);
    if (k === null || k === undefined) continue;
    m.set(k, [...(m.get(k) ?? []), p]);
  }
  return m;
}

export function matchRows(places: Place[], rows: CrmRow[]): { results: MatchResult[]; summary: Record<string, number> } {
  const byId = new Map<string, Place>();
  for (const p of places) {
    byId.set(p.place_id, p);
    if (p.place_path) byId.set(p.place_path, p);
  }
  const byPhone = index(places, (p) => normPhone(p.phone));
  const byDomain = index(places, (p) => normDomain(p.website));
  const byStreet = index(places, (p) => streetLine(p.address));
  // name words -> places, so a row is compared only with places sharing a word
  // (similarity >= 0.6 needs one); was every row x every place, 632 ms for 500 x 447
  const placeWords = places.map((p) => nameTokens(p.name));
  const byWord = new Map<string, number[]>();
  placeWords.forEach((ws, i) => ws.forEach((w) => byWord.set(w, [...(byWord.get(w) ?? []), i])));

  const results: MatchResult[] = rows.map((row, i) => {
    const crm_id = row.id ?? String(i + 1);
    if (row.place_id && byId.has(row.place_id)) {
      const p = byId.get(row.place_id)!;
      return { crm_id, status: "matched", place_id: p.place_id, place_name: p.name, key: "place_id", confidence: 1 };
    }
    // score every place that shares at least one key
    const why = new Map<string, string[]>();
    const add = (ps: Place[] | undefined, reason: string) => {
      for (const p of ps ?? []) why.set(p.place_id, [...(why.get(p.place_id) ?? []), reason]);
    };
    const phone = normPhone(row.phone);
    const domain = normDomain(row.website);
    const street = streetLine(row.address);
    const phoneHits = phone ? byPhone.get(phone)?.filter((p) => phonesMatch(row.phone, p.phone)) : undefined;
    const domainHits = domain ? byDomain.get(domain) : undefined;
    add(phoneHits, phoneHits && phoneHits.length > 1 ? "shared_phone" : "phone");
    add(domainHits, domainHits && domainHits.length > 1 ? "shared_domain" : "domain");
    add(street ? byStreet.get(street) : undefined, "street_address");
    if (row.name) {
      const words = nameTokens(row.name);
      const seen = new Set<number>();
      for (const w of words) for (const i of byWord.get(w) ?? []) seen.add(i);
      for (const i of seen) if (jaccard(words, placeWords[i]) >= 0.6) add([places[i]], "name");
    }
    if (!why.size) {
      const missing = [!row.phone && "phone", !row.website && "website", !row.address && "address"].filter(Boolean);
      return {
        crm_id,
        status: "unmatched",
        reason: missing.length ? `no place shares a key; the CRM row has no ${missing.join(", ")}` : "no place shares a phone, domain, street address or similar name",
      };
    }
    const weight: Record<string, number> = { phone: 0.6, shared_phone: 0.25, domain: 0.45, shared_domain: 0.15, street_address: 0.35, name: 0.3 };
    const scored = [...why.entries()]
      .map(([id, reasons]) => {
        const p = byId.get(id)!;
        let score = reasons.reduce((s, r) => s + (weight[r] ?? 0), 0);
        if (reasons.includes("name")) score += 0.3 * (nameSimilarity(row.name, p.name) - 0.6);
        return { p, reasons, score: Math.min(1, score) };
      })
      .sort((a, b) => b.score - a.score);
    const [best, second] = scored;
    const decisive = best.score >= 0.6 && (!second || best.score - second.score >= 0.2);
    if (decisive) {
      return {
        crm_id,
        status: "matched",
        place_id: best.p.place_id,
        place_name: best.p.name,
        key: best.reasons.join("+"),
        confidence: Math.round(best.score * 100) / 100,
      };
    }
    return {
      crm_id,
      status: "ambiguous",
      reason: best.score < 0.6 ? "only weak keys agree (shared phone/domain or a similar name)" : "several places score alike",
      candidates: scored.slice(0, 5).map((s) => ({ place_id: s.p.place_id, name: s.p.name, address: s.p.address ?? null, why: s.reasons })),
    };
  });
  const summary: Record<string, number> = { matched: 0, ambiguous: 0, unmatched: 0 };
  for (const r of results) summary[r.status]++;
  return { results, summary };
}

/** How usable each join key is across a set of places. */
export function keyCoverage(places: Place[]) {
  const phones = index(places, (p) => phoneDigits(p.phone)?.slice(-9) ?? null);
  const domains = index(places, (p) => normDomain(p.website));
  const sharedPhones = [...phones.values()].filter((v) => v.length > 1);
  const sharedDomains = [...domains.values()].filter((v) => v.length > 1);
  return {
    places: places.length,
    place_path: places.filter((p) => p.place_path).length,
    phone: places.filter((p) => p.phone).length,
    website: places.filter((p) => p.website).length,
    address: places.filter((p) => p.address).length,
    shared_phone_numbers: sharedPhones.length,
    places_on_shared_phones: sharedPhones.reduce((s, v) => s + v.length, 0),
    shared_domains: sharedDomains
      .sort((a, b) => b.length - a.length)
      .slice(0, 5)
      .map((v) => ({ domain: normDomain(v[0].website), places: v.length })),
  };
}
