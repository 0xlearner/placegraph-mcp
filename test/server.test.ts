import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it } from "vitest";

import { createServer } from "../src/server.js";
import { fakeApify, type FakeApify } from "./helpers.js";

let apify: FakeApify;
let client: Client;

async function connect(token = "test-token") {
  apify = fakeApify();
  const server = createServer({ token: () => token, fetch: apify.fetch, defaultWaitSecs: 0 });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "test", version: "0" });
  await client.connect(b);
}

async function call(name: string, args: Record<string, unknown>) {
  const res: any = await client.callTool({ name, arguments: args });
  const body = JSON.parse(res.content[0].text);
  return { error: !!res.isError, body, raw: res.content[0].text as string };
}

beforeEach(() => connect());

describe("tool list", () => {
  it("every tool has a title and read/destructive hints", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["alternatives", "competitor_graph", "enrich_leads", "export_graph", "find_places", "job_status", "match_entities", "review_responses", "site_selection", "territory_leads", "walk_times"].sort(),
    );
    for (const t of tools) {
      expect(t.annotations?.title, t.name).toBeTruthy();
      expect(typeof t.annotations?.readOnlyHint, t.name).toBe("boolean");
      expect(typeof t.annotations?.destructiveHint, t.name).toBe("boolean");
      expect(typeof t.annotations?.openWorldHint, t.name).toBe("boolean");
      expect(t.name.length).toBeLessThanOrEqual(64);
    }
  });
});

describe("competitor graph flow", () => {
  it("starts the run with the actor's inputs and a cost cap, then analyzes", async () => {
    const r = await call("competitor_graph", { query: "coffee shop", location: "Austin, TX", competitors_per_place: 24 });
    expect(r.error).toBe(false);
    expect(apify.started[0].input).toMatchObject({
      mode: "search",
      searchQuery: "coffee shop",
      maxResults: 30,
      includePeopleAlsoSearch: true,
      maxPeopleAlsoSearch: 24,
      resolvePeopleAlsoSearch: true,
    });
    expect(apify.started[0].query.get("memory")).toBe("2048");
    expect(Number(apify.started[0].query.get("maxTotalChargeUsd"))).toBeGreaterThan(2);
    expect(r.body.status).toBe("SUCCEEDED");
    expect(r.body.estimate_usd).toBeCloseTo(2.242, 2);
    expect(r.body.result.anchors[0].name).toBe("Houndstooth Coffee");
    expect(r.body.result.communities.count).toBeGreaterThanOrEqual(4);

    const jobId = r.body.job_id;
    const houndstooth = r.body.result.anchors[0].place_id;
    const alt = await call("alternatives", { job_id: jobId, place_id: houndstooth });
    expect(alt.body.alternatives.length).toBeGreaterThan(5);
    // same clustering as the graph summary (it used to include off-category places)
    const mine = r.body.result.communities.list.find((c: any) => c.members.some((m: any) => m.place_id === houndstooth));
    expect(alt.body.place.community).toBe(mine.id);
    const focus: any = await client.callTool({ name: "export_graph", arguments: { job_id: jobId, format: "mermaid", focus_place_id: houndstooth } });
    expect(focus.isError).toBeFalsy();
    expect(focus.content[0].text).toContain("Houndstooth Coffee");
    // export is plain text, not JSON
    const res: any = await client.callTool({ name: "export_graph", arguments: { job_id: jobId, format: "cypher" } });
    expect(res.content[0].text).toContain("PEOPLE_ALSO_SEARCH");
  });

  it("refuses above max_cost_usd without starting anything", async () => {
    const r = await call("competitor_graph", { query: "coffee shop", location: "Austin, TX", max_places: 60, competitors_per_place: 24, max_cost_usd: 1 });
    expect(r.error).toBe(true);
    expect(r.body.error).toMatch(/above max_cost_usd/);
    expect(apify.started.length).toBe(0);
  });

  it("returns a job id while runs are going, and the result later", async () => {
    await connect();
    apify.status = "RUNNING";
    const r = await call("competitor_graph", { query: "coffee shop", location: "Austin, TX" });
    expect(r.body.status).toBe("RUNNING");
    expect(r.body.job_id).toMatch(/^pg1_/);
    apify.status = "SUCCEEDED";
    const done = await call("job_status", { job_id: r.body.job_id, wait_s: 0 });
    expect(done.body.status).toBe("SUCCEEDED");
    expect(done.body.result.anchors.length).toBeGreaterThan(0);
  });
});

describe("territory leads -> enrich -> find/match", () => {
  it("chains the grid, the lead enrichment and the free tools", async () => {
    const grid = await call("territory_leads", { query: "dentist", location: "Austin, TX" });
    expect(apify.started[0].input).toMatchObject({ enableGridSearch: true, gridCellSizeKm: 2, gridSearchRadiusKm: 10, gridMaxCells: 25, scrapePlaceDetails: true });
    expect(grid.body.result.summary.places).toBe(447);
    expect(grid.body.result.preview_lowest_rated.length).toBe(10);

    const enriched = await call("enrich_leads", { job_id: grid.body.job_id, top_n: 20, categories: ["Dentist"] });
    expect(apify.started[1].input.mode).toBe("placeDetails");
    expect(apify.started[1].input.places.length).toBe(20);
    expect(enriched.body.result.ranked[0].outreach_score).toBeGreaterThan(0);

    const late = await call("find_places", { job_id: grid.body.job_id, category: "Dentist", open_at: "19:00", limit: 5 });
    expect(late.body.matches).toBeGreaterThan(0);
    expect(late.body.places.length).toBeLessThanOrEqual(5);

    const m = await call("match_entities", { job_id: grid.body.job_id, rows: [{ id: "1", name: "Nobody Dental" }] });
    expect(m.body.summary).toBeDefined();
    expect(m.body.join_keys.places).toBe(447);
  });

  it("rejects the wrong job kind", async () => {
    const g = await call("competitor_graph", { query: "coffee shop", location: "Austin, TX" });
    const r = await call("enrich_leads", { job_id: g.body.job_id });
    expect(r.error).toBe(true);
  });
});

describe("site selection -> walk times", () => {
  it("one nearby run per candidate, then routes to the nearest", async () => {
    const s = await call("site_selection", { candidates: ["1100 S Lamar Blvd, Austin, TX", "2525 W Anderson Ln, Austin, TX"], category: "gym" });
    expect(apify.started.map((x) => x.input.mode)).toEqual(["nearby", "search", "nearby", "search"]);
    expect(apify.started[1].input).toMatchObject({ searchQuery: "gym", location: "1100 S Lamar Blvd, Austin, TX", includePopularTimes: true });
    expect(s.body.result.candidates.length).toBe(2);
    const lamar = s.body.result.candidates[0];
    expect(lamar.anchor.coordinates.lat).toBeCloseTo(30.2557, 3);
    expect(lamar.competitors_found).toBeGreaterThan(10); // nearby ring + wider search, deduplicated
    expect(lamar.beyond_radius).toBeGreaterThan(0); // the search reaches past 3 km
    const w = await call("walk_times", { job_id: s.body.job_id, nearest: 3 });
    const routes = apify.started.filter((x) => x.input.mode === "directions");
    expect(routes.length).toBe(6);
    expect(routes[0].input.origin).toMatch(/^30\.\d+,-97\.\d+$/);
    expect(w.body.result.candidates.length).toBe(2);
  });
});

describe("run cost caps", () => {
  it("cap each run for paying users, not for the actor's owner", async () => {
    await call("review_responses", { places: ["a"] });
    expect(apify.started[0].query.get("maxTotalChargeUsd")).toBeTruthy();
    await connect();
    apify.me = "nextgensda";
    await call("review_responses", { places: ["a"] });
    expect(apify.started[0].query.get("maxTotalChargeUsd")).toBeNull();
  });
});

describe("review responses", () => {
  it("reads newest reviews and reports reply rates", async () => {
    const r = await call("review_responses", { query: "Jiffy Lube", location: "Austin, TX", max_places: 5 });
    expect(apify.started[0].input).toMatchObject({ includeReviews: true, maxReviewsPerPlace: 100, reviewsSort: "newest", maxResults: 5 });
    expect(r.body.result.rollup.locations).toBe(5);
    expect(r.body.result.locations[0].latency.unknown).toBe(0);
  });

  it("needs places or a search", async () => {
    expect((await call("review_responses", {})).error).toBe(true);
  });
});

describe("auth", () => {
  it("explains a missing or bad token", async () => {
    await connect("");
    const r = await call("job_status", { job_id: "pg1_x" });
    expect(r.error).toBe(true);
    await connect("wrong");
    const r2 = await call("territory_leads", { query: "dentist", location: "Austin" });
    expect(r2.body.error).toMatch(/token/);
  });
});
