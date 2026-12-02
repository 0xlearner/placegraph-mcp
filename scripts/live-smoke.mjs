// Live smoke test: the built stdio server against real Apify runs (small sizes).
// usage: APIFY_TOKEN=... node scripts/live-smoke.mjs [reviews] [site] [graph] [leads]
// (all four by default; ~$0.40 on the token's account)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "node",
  args: ["dist/stdio.js"],
  env: { ...process.env, APIFY_TOKEN: process.env.APIFY_TOKEN ?? "" },
});
const client = new Client({ name: "live-smoke", version: "0" });
await client.connect(transport);

async function call(name, args) {
  const t0 = Date.now();
  const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 600_000 });
  const text = res.content[0].text;
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { text };
  }
  console.log(`## ${name}${res.isError ? " ERROR" : ""} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  return { error: !!res.isError, body };
}

async function finish(r) {
  let cur = r;
  while (!cur.error && cur.body.status === "RUNNING") cur = await call("job_status", { job_id: cur.body.job_id, wait_s: 60 });
  if (cur.error) console.log(JSON.stringify(cur.body).slice(0, 600));
  else console.log(`status ${cur.body.status}, charged $${cur.body.charged_usd}, estimate $${r.body.estimate_usd}`);
  return cur;
}

const show = (label, x, n = 1500) => console.log(`\n=== ${label}\n${(JSON.stringify(x ?? null, null, 1) ?? "null").slice(0, n)}`);

const steps = {
  async reviews() {
    const r = await finish(await call("review_responses", { places: ["0x8644b5b434046875:0x644e6eb422388b7a", "Jiffy Lube 1806 E Riverside Dr Austin TX"], reviews_per_place: 20 }));
    show("review_responses", { rollup: r.body.result?.rollup, latency_unknown: r.body.result?.locations.map((l) => l.latency.unknown) });
  },
  async site() {
    const s = await finish(await call("site_selection", { candidates: ["1100 S Lamar Blvd, Austin, TX 78704"], category: "gym" }));
    const c = s.body.result?.candidates[0];
    show("site_selection", c && { anchor: c.anchor, found: c.competitors_found, beyond: c.beyond_radius, rentals: c.rentals_dropped, within: c.within, cov: c.popular_times_coverage, sat: c.saturation_index, nearest: c.competitors.slice(0, 5).map((x) => [x.name, x.distance_m, x.peak?.occupancy_percent]) });
    if (!s.error) {
      const w = await finish(await call("walk_times", { job_id: s.body.job_id, nearest: 2 }));
      show("walk_times", w.body.result);
    }
  },
  async graph() {
    const g = await finish(await call("competitor_graph", { query: "coffee shop", location: "Austin, TX", max_places: 5, competitors_per_place: 6 }));
    const r = g.body.result;
    show("competitor_graph", r && { nodes: r.nodes, edges: r.edges, anchors: r.anchors.slice(0, 3).map((a) => [a.name, a.listed_by]), communities: r.communities.count });
    if (r?.anchors[0]) show("alternatives", (await call("alternatives", { job_id: g.body.job_id, place_id: r.anchors[0].place_id })).body.alternatives?.slice(0, 3), 800);
  },
  async leads() {
    const t = await finish(await call("territory_leads", { query: "dentist", location: "Austin, TX", radius_km: 3, cell_km: 2, max_cells: 4, max_places: 60 }));
    show("territory_leads", t.body.result?.summary, 600);
    if (t.error) return;
    const e = await finish(await call("enrich_leads", { job_id: t.body.job_id, top_n: 3, competitors_per_place: 4 }));
    show("enrich_leads", e.body.result?.ranked?.map((l) => [l.lead.name, l.lead.rating, l.competitor_median_rating, l.outreach_score]), 800);
    show("find_places", (await call("find_places", { job_id: t.body.job_id, open_at: "18:30", limit: 3 })).body, 800);
  },
};

const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(steps);
await Promise.all(want.map((s) => steps[s]().catch((e) => console.log(`${s} failed: ${e.message}`))));
await client.close();
