import { describe, expect, it } from "vitest";

import { exportGraph } from "../src/export.js";
import { anchors, buildPasGraph, communities, neighbourhood } from "../src/graph.js";
import { decodeJob, encodeJob, BadJobId, type Job } from "../src/jobs.js";
import { pickLeads, scoreLead, territorySummary } from "../src/leads.js";
import { keyCoverage, matchRows } from "../src/match.js";
import { latencyBucket, locationReport } from "../src/responses.js";
import { candidateReport, nearest, overlap } from "../src/site.js";
import { categoriesOf, normDomain, normPhone, openAt, phonesMatch, openingIntervals, relativeAge, streetLine, type Place } from "../src/util.js";
import { fixture, META } from "./helpers.js";

const coffee = fixture("coffee_pas");
const grid = fixture("dentists_grid");
const leads = fixture("dentist_leads_pas");
const reviews = fixture("reviews_newest");
const finished = Date.parse(META.reviews_newest_finished_at);

describe("util", () => {
  it("parses relative ages into ranges", () => {
    expect(relativeAge("7 hours ago")).toEqual({ min: 7 * 3_600_000, max: 8 * 3_600_000 });
    expect(relativeAge("Edited a day ago")).toEqual({ min: 86_400_000, max: 2 * 86_400_000 });
    expect(relativeAge("3 months ago")?.min).toBe(90 * 86_400_000);
    expect(relativeAge("il y a 13 heures")).toBeNull();
  });

  it("reads every opening-hours style the data has", () => {
    const iv = openingIntervals({
      monday: ["8 AM–5 PM"],
      tuesday: ["8 a.m.–5 p.m."],
      wednesday: ["7.30 am–4.30 pm"],
      thursday: ["11 AM–2 AM"],
      friday: ["Open 24 hours"],
      saturday: ["Closed"],
    });
    expect(iv.get("monday")).toEqual([[480, 1020]]);
    expect(iv.get("tuesday")).toEqual([[480, 1020]]);
    expect(iv.get("wednesday")).toEqual([[450, 990]]);
    expect(iv.get("thursday")).toEqual([[660, 1560]]);
    expect(iv.get("friday")).toEqual([[0, 1440]]);
    expect(iv.get("saturday")).toEqual([]);
    const p = { place_id: "x", name: "x", opening_hours: { schedule: { thursday: ["11 AM–2 AM"] } } } as Place;
    expect(openAt(p, 23 * 60, ["thursday"])).toBe(true);
    expect(openAt(p, 60, ["friday"])).toBe(true); // past midnight from Thursday
    expect(openAt(p, 9 * 60, ["thursday"])).toBe(false);
  });

  it("keys street addresses the same whatever the unit or suffix style", () => {
    const same = [
      ["211 Walter Seaholm Dr", "211 Walter Seaholm Dr LR 160, Austin, TX 78701, United States"],
      ["201 West 5th Street Suite 175", "201 W 5th St Ste 175, Austin, TX 78701"],
      ["1717 W 6th St #365", "1717 W 6th St Ste 365, Austin, TX 78703"],
      ["1601 South Lamar", "1601 S Lamar Blvd, Austin, TX 78704"],
      ["1000 E 5th St", "Corazón, 1000 E 5th St. Ste 110, Austin, TX 78702"],
    ];
    for (const [a, b] of same) expect(streetLine(a)).toBe(streetLine(b));
    expect(streetLine("1601 S Lamar Blvd")).not.toBe(streetLine("1509 S Lamar Blvd"));
    expect(streetLine("Austin, TX 78701, United States")).toBeNull();
  });

  it("keys street addresses in other countries' orders (2026-12-03 probe)", () => {
    const same = [
      ["Brückenstraße 2, 10179 Berlin", "Brückenstr. 2, Berlin"],
      ["C. de los Madrazo, 12, Centro, 28014 Madrid", "C. de los Madrazo 12, Madrid"],
      ["Av. Rui Barbosa, 70, Coroados - SP, 16260-000", "Av. Rui Barbosa 70"],
      ["Balabanağa, Fethibey Cd. No:18, 34134 Fatih/İstanbul", "Fethibey Cd. No 18"],
      ["Rochdelskaya St, 11/5, Moscow, 123022", "Rochdelskaya Street 11/5"],
      ["Makrigianni 17, Athina 117 42", "Makrigianni 17, Athens"],
      ["〒160-0022 Tokyo, Shinjuku City, Shinjuku, 3 Chome−7−4 ２F", "3 Chome-7-4"],
    ];
    for (const [a, b] of same) expect(streetLine(a)).toBe(streetLine(b));
    // no street number, or only postcode + city: no key rather than a false one
    for (const a of ["Adora Cl, Lagos Mainland, Lagos 104102, Lagos", "Business Village - Deira - Dubai", "Lindsay Court, Loampit Vale, London SE13 7LL"]) {
      expect(streetLine(a)).toBeNull();
    }
  });

  it("normalizes phones and domains", () => {
    expect(normPhone("+1 512-713-1099")).toBe(normPhone("(512) 713-1099"));
    // Google formats a number for the viewer's country (2026-12-03 probe, 32 countries)
    for (const [a, b] of [
      ["030 20619795", "+49 30 20619795"],
      ["8 (495) 605-07-96", "+7 495 605-07-96"],
      ["809 6813", "+679 809 6813"],
      ["0392 337 058", "+84 392 337 058"],
      ["(212) 388-5040", "+1 212-388-5040"],
    ]) {
      expect(phonesMatch(a, b)).toBe(true);
      expect(normPhone(a)).toBe(normPhone(b));
    }
    expect(phonesMatch("030 20619795", "030 20619796")).toBe(false);
    expect(normDomain("https://www.swishsmiles.com/location/downtown")).toBe("swishsmiles.com");
    expect(normDomain("not a url at all")).toBeNull();
  });

  it("every opening-hours string in the grid parses", () => {
    let unparsed = 0;
    for (const r of grid) {
      for (const [, ranges] of Object.entries(r.opening_hours?.schedule ?? {})) {
        for (const s of ranges) if (s !== "Closed" && !openingIntervals({ x: [s] }).get("x")?.length) unparsed++;
      }
    }
    expect(unparsed).toBe(0);
  });
});

describe("PAS graph (Austin coffee shops)", () => {
  const built = buildPasGraph(coffee);

  it("builds seeds and their PAS neighbourhood", () => {
    expect(coffee.length).toBe(30);
    expect(built.graph.order).toBeGreaterThan(200);
    expect(built.graph.size).toBeGreaterThan(480);
    expect(built.seedsWithoutPas.length).toBe(7);
    expect(built.unresolved).toBe(5);
  });

  it("finds the category anchors", () => {
    const top = anchors(built.graph, { limit: 5 });
    expect(top[0].name).toBe("Houndstooth Coffee");
    expect(top[0].listed_by).toBe(11);
    expect(top.every((a) => a.in_category)).toBe(true);
  });

  it("detects stable communities", () => {
    const a = communities(built.graph);
    const b = communities(built.graph);
    expect(a.count).toBeGreaterThanOrEqual(4);
    expect(a.modularity).toBeGreaterThan(0.35);
    expect([...a.membership.entries()]).toEqual([...b.membership.entries()]); // seeded
    const ids = new Set(a.membership.values());
    expect(ids.size).toBe(a.count);
  });

  it("keeps off-category places out unless asked", () => {
    const inCat = communities(built.graph);
    const all = communities(built.graph, { offCategory: true });
    expect(all.membership.size).toBeGreaterThan(inCat.membership.size);
  });

  it("walks the neighbourhood both ways", () => {
    const houndstooth = anchors(built.graph, { limit: 1 })[0].place_id;
    const near = neighbourhood(built.graph, houndstooth, 1);
    expect(near.length).toBe(11 + built.graph.outDegree(houndstooth) - near.filter((n) => n.lists_it && n.listed_by_it).length);
    expect(near.every((n) => n.lists_it || n.listed_by_it)).toBe(true);
  });

  it("exports", () => {
    const cypher = exportGraph(built.graph, "cypher");
    expect(cypher).toContain("MERGE (p:Place {place_id:");
    expect(cypher).toContain("[r:PEOPLE_ALSO_SEARCH]");
    const graphml = exportGraph(built.graph, "graphml");
    expect(graphml.startsWith("<?xml")).toBe(true);
    expect(JSON.parse(exportGraph(built.graph, "json")).nodes.length).toBeGreaterThan(100);
    expect(() => exportGraph(built.graph, "mermaid")).toThrow(/small graphs/);
  });

  it("exports one place's neighbourhood as a small diagram", () => {
    const houndstooth = anchors(built.graph, { limit: 1 })[0].place_id;
    const members = new Set(neighbourhood(built.graph, houndstooth, 1).map((n) => n.place_id));
    const mermaid = exportGraph(built.graph, "mermaid", { focus: { center: houndstooth, members } });
    expect(mermaid).toContain("Houndstooth Coffee");
    const lines = mermaid.split("\n").filter((l) => l.includes('["'));
    expect(lines.length).toBeLessThanOrEqual(members.size + 1);
    expect(lines.length).toBeGreaterThan(5);
  });

  it("leaves out PAS entries in other cities (a chain's far branches)", () => {
    const seed = coffee.find((r) => r.people_also_search?.some((p) => p.place_id && p.coordinates))!;
    const far = { ...seed.people_also_search!.find((p) => p.place_id && p.coordinates)! };
    far.place_id = "0xfar:0xbranch";
    far.coordinates = { lat: 39.97, lng: -75.13 }; // Philadelphia
    const rows = coffee.map((r) => (r === seed ? { ...r, people_also_search: [...r.people_also_search!, far] } : r));
    const b = buildPasGraph(rows);
    expect(b.graph.hasNode("0xfar:0xbranch")).toBe(false);
    expect(b.farDropped).toBe(built.farDropped + 1);
  });
});

describe("territory leads (Austin dentists)", () => {
  it("summarizes the grid", () => {
    const s = territorySummary(grid);
    expect(s.places).toBe(447);
    expect(s.grid_cells).toBe(23);
    expect(s.top_categories[0].category).toBe("Dentist");
  });

  it("picks the lowest-rated with enough reviews", () => {
    const picked = pickLeads(grid, { pick: "lowest_rated", n: 5, minReviews: 50, categories: ["Dentist"] });
    expect(picked.length).toBe(5);
    expect(picked.every((p) => (p.review_count ?? 0) >= 50 && categoriesOf(p).includes("dentist"))).toBe(true);
    expect(picked[0].rating!).toBeLessThanOrEqual(picked[4].rating!);
  });

  it("scores leads against their PAS competitors", () => {
    const swish = leads.find((l) => l.name === "Swish Dental Downtown")!;
    const s = scoreLead(swish, new Set(categoriesOf(swish)));
    expect(s.rating_gap).toBeCloseTo(0.4, 1);
    expect(s.outreach_score).toBeGreaterThan(50);
    const noPas = leads.find((l) => !(l.people_also_search ?? []).length)!;
    expect(scoreLead(noPas, new Set(categoriesOf(noPas))).outreach_score).toBeNull();
  });
});

describe("review responses (5 locations x 100 newest)", () => {
  it("reports reply rates and latency buckets", () => {
    const reps = reviews.map((r) => locationReport(r, finished));
    expect(reps.map((r) => r.reviews_read)).toEqual([100, 100, 100, 100, 100]);
    expect(reps.every((r) => (r.reply_rate ?? 0) >= 0.89)).toBe(true);
    for (const r of reps) {
      const known = Object.values(r.latency).reduce((a, b) => a + b, 0);
      expect(known).toBe(Math.round((r.reply_rate ?? 0) * r.reviews_read));
      expect(r.latency.unknown).toBe(0); // every response date parsed (English)
    }
  });

  it("buckets a same-day reply", () => {
    const r = { owner_response: "x", owner_response_date: "2 hours ago", published_at: new Date(finished - 5 * 3_600_000).toISOString() };
    expect(latencyBucket(r, finished)).toBe("same_day");
    const coarse = { owner_response: "x", owner_response_date: "a month ago", published_at: new Date(finished - 40 * 86_400_000).toISOString() };
    expect(latencyBucket(coarse, finished)).toBe("uncertain");
  });
});

describe("site selection (gyms near two candidates)", () => {
  const lamar = fixture("gyms_lamar");
  const anderson = fixture("gyms_anderson");

  it("drops rentals and measures from the anchor", () => {
    const rep = candidateReport("1100 S Lamar Blvd", lamar);
    expect(rep.anchor?.coordinates.lat).toBeCloseTo(30.2557, 3);
    expect(rep.rentals_dropped).toBe(10);
    expect(rep.competitors_found).toBe(10);
    expect(rep.popular_times_coverage).toBe(0.5);
    expect(rep.competitors[0].distance_m!).toBeLessThanOrEqual(rep.competitors[1].distance_m!);
    expect(rep.saturation_index).toBeGreaterThan(0);
    expect(rep.busiest_slots.length).toBe(5);
  });

  it("compares candidates and picks route targets", () => {
    const a = candidateReport("Lamar", lamar);
    const b = candidateReport("Anderson", anderson);
    expect(overlap([a, b])[0].shared.length).toBeGreaterThanOrEqual(0);
    expect(nearest(anderson, 4).length).toBe(4);
  });
});

describe("entity matching", () => {
  it("matches on a unique phone and flags shared ones", () => {
    const cov = keyCoverage(grid);
    expect(cov.shared_phone_numbers).toBeGreaterThan(10);
    const byPhone = new Map<string, number>();
    for (const p of grid) if (p.phone) byPhone.set(normPhone(p.phone)!, (byPhone.get(normPhone(p.phone)!) ?? 0) + 1);
    const unique = grid.find((p) => p.phone && byPhone.get(normPhone(p.phone)!) === 1 && !p.website)!;
    const shared = grid.find((p) => p.phone && byPhone.get(normPhone(p.phone)!)! > 2)!;
    const { results, summary } = matchRows(grid, [
      { id: "a", name: unique.name, phone: unique.phone! },
      { id: "b", phone: shared.phone! },
      { id: "c", name: "Totally Unknown Business LLC" },
      { id: "d", place_id: grid[0].place_path! },
    ]);
    expect(results[0]).toMatchObject({ status: "matched", place_id: unique.place_id });
    expect(results[1].status).toBe("ambiguous");
    expect(results[2]).toMatchObject({ status: "unmatched" });
    expect(results[2].reason).toMatch(/no phone, website, address/);
    expect(results[3]).toMatchObject({ status: "matched", key: "place_id" });
    expect(summary.matched).toBe(2);
  });
});

describe("job ids", () => {
  it("round-trip and reject junk", () => {
    const job: Job = { v: 1, kind: "competitor_graph", runs: [{ id: "r1", ds: "d1", role: "seeds", label: "Café – Zürich" }], params: { q: 1 }, createdAt: "2026-12-02T00:00:00Z" };
    expect(decodeJob(encodeJob(job))).toEqual(job);
    expect(() => decodeJob("nope")).toThrow(BadJobId);
    expect(() => decodeJob("pg1_!!!")).toThrow(BadJobId);
  });
});
