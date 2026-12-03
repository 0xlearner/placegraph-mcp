/**
 * placegraph-mcp: tools over the Google Maps Full Suite actor on Apify.
 * Heavy tools start actor runs and return a job id; job_status returns the
 * analysis once the runs finish. Runs bill the caller's Apify account.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { Apify, TERMINAL, type FetchLike, type RunInfo } from "./apify.js";
import { exportGraph, type ExportFormat } from "./export.js";
import { anchors, buildPasGraph, communities, neighbourhood } from "./graph.js";
import { allRuns, decodeJob, encodeJob, type Job, type JobKind, type JobRun } from "./jobs.js";
import { pickLeads, scoreLead, territorySummary, type LeadPick } from "./leads.js";
import { keyCoverage, matchRows, type CrmRow } from "./match.js";
import { cost, merge, prices, starts, type EventCounts } from "./pricing.js";
import { locationReport, rollup } from "./responses.js";
import { candidateReport, nearest, overlap } from "./site.js";
import {
  categoriesOf,
  compactPlace,
  haversineM,
  isRental,
  openAt,
  PLACE_FIELDS,
  round,
  type LatLng,
  type Place,
} from "./util.js";

export const VERSION = "0.1.0";

export interface ServerOptions {
  /** The Apify token for this session (stdio: APIFY_TOKEN; HTTP: the bearer token). */
  token: () => string | undefined;
  fetch?: FetchLike;
  actorId?: string;
  /** How long a run-starting tool waits for its runs before returning a job id (seconds). */
  defaultWaitSecs?: number;
  /** Per-call limits for a constrained host (the free Cloudflare Worker); none for stdio. */
  limits?: Limits;
}

/**
 * Work caps for a host that can't run unbounded work per call. The server is
 * created per request there, so counts are per call. Over a cap, a tool
 * degrades (partial result + a note) instead of being cut off by the host.
 */
export interface Limits {
  /** Outgoing requests per call (Workers free plan: 50). */
  subrequests?: number;
  /** Graph edges above which community detection (Louvain, the CPU-heavy step) is skipped. */
  graphEdges?: number;
  /** CRM rows per match_entities call. */
  matchRows?: number;
}

export const HOSTED_NOTE = "on the hosted server (Cloudflare free plan) each call has a small CPU and request budget; the local server (npx -y github:0xlearner/placegraph-mcp) has none";

const INSTRUCTIONS = `placegraph turns Google Maps data into a knowledge graph. Data comes from the "Google Maps Full Suite" actor on Apify, run on the user's Apify account (pay per event).

Workflow: tools that collect data (competitor_graph, territory_leads, enrich_leads, site_selection, walk_times, review_responses) start actor runs and wait up to wait_s seconds. If the runs aren't done, they return a job_id: call job_status(job_id) until status is SUCCEEDED (runs take 1-15 minutes; competitor graphs and grid searches are the slow ones). Each tool shows an estimated cost first and refuses to start above max_cost_usd.

Once a job has finished, find_places, alternatives, match_entities and export_graph work on its data for free (no new runs).

"People Also Search For" (PAS) is the list Google shows next to a place of the places people also look at: the graph's edges. Not every place has one.`;

type Json = Record<string, unknown>;

function text(obj: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(obj, null, 1) }] };
}

function fail(message: string, extra: Json = {}) {
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message, ...extra }, null, 1) }], isError: true };
}

interface RunSpec {
  input: Json;
  memoryMb: number;
  role: string;
  label?: string;
  events: EventCounts; // upper-bound estimate
}

const RUN_TOOL = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const READ_TOOL = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const waitArg = z.number().int().min(0).max(120).optional().describe("Seconds to wait for the runs before returning a job id (default 45).");
const maxCostArg = z.number().positive().max(100).optional().describe("Refuse to start if the estimated cost is above this (USD). Default 5.");

export function createServer(opts: ServerOptions): McpServer {
  const server = new McpServer({ name: "placegraph-mcp", version: VERSION }, { instructions: INSTRUCTIONS });
  const limits = opts.limits ?? {};
  let used = 0; // outgoing requests in this server's lifetime (per call on the hosted server)
  const left = () => (limits.subrequests ?? Infinity) - used;
  const baseFetch: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init));
  const counted: FetchLike = (url, init) => {
    used++;
    return baseFetch(url, init);
  };
  const apify = () => new Apify(opts.token() ?? "", counted, opts.actorId);
  /** Communities unless the graph is over the host's budget (null then). */
  const communitiesWithin = (graph: Parameters<typeof communities>[0], offCategory: boolean) =>
    limits.graphEdges !== undefined && graph.size > limits.graphEdges ? null : communities(graph, { offCategory });
  const tooBigNote = (graph: { size: number }) =>
    `communities skipped: ${graph.size} edges is over this server's ${limits.graphEdges}-edge budget (${HOSTED_NOTE}). Anchors and alternatives still work; for clusters use fewer competitors_per_place or the local server.`;
  const defaultWait = opts.defaultWaitSecs ?? 45;

  // ---- job lifecycle ------------------------------------------------------------------

  // The actor's owner isn't billed per event; Apify then applies a run's
  // maxTotalChargeUsd to platform usage instead, so owner runs go uncapped.
  let owner: Promise<boolean> | undefined;
  const ownsActor = (client: Apify) =>
    (owner ??= Promise.all([client.me(), client.owner()])
      .then(([me, own]) => !!me && me === own)
      .catch(() => false));

  async function startJob(kind: JobKind, specs: RunSpec[], params: Json, maxCost: number | undefined, waitSecs: number | undefined, base?: Job) {
    const client = apify();
    const p = await prices(client);
    const capRuns = !(await ownsActor(client));
    const estimate = cost(merge(...specs.map((s) => s.events)), p);
    const limit = maxCost ?? 5;
    if (estimate > limit) {
      return fail(`Estimated cost $${estimate} is above max_cost_usd ($${limit}). Lower the sizes or raise max_cost_usd.`, { estimate_usd: estimate });
    }
    // starting N runs and checking them once takes ~2N requests (+ prices/owner)
    if (2 * specs.length + 4 > left()) {
      return fail(`This needs ${specs.length} actor runs, more than one call can start (${HOSTED_NOTE}). Use fewer candidates/routes per call, or the local server.`);
    }
    const runs: JobRun[] = [];
    for (const s of specs) {
      const runCap = Math.max(0.01, Math.ceil(cost(s.events, p) * 100) / 100 + 0.01);
      const r = await client.start(s.input, { memoryMb: s.memoryMb, maxTotalChargeUsd: capRuns ? runCap : undefined });
      runs.push({ id: r.id, ds: r.datasetId, role: s.role, label: s.label });
    }
    const job: Job = { v: 1, kind, runs, params, createdAt: new Date().toISOString(), base };
    return status(job, waitSecs ?? defaultWait, { estimate_usd: estimate });
  }

  async function runStates(client: Apify, runs: JobRun[], waitSecs: number): Promise<RunInfo[]> {
    const deadline = Date.now() + waitSecs * 1000;
    let states = await Promise.all(runs.map((r) => client.run(r.id, 0)));
    const reserve = 2 * runs.length + 3; // dataset reads + prices after the runs finish
    while (states.some((s) => !TERMINAL.has(s.status)) && Date.now() < deadline && left() - states.filter((s) => !TERMINAL.has(s.status)).length >= reserve) {
      const left = Math.min(60, Math.ceil((deadline - Date.now()) / 1000));
      states = await Promise.all(runs.map((r, i) => (TERMINAL.has(states[i].status) ? states[i] : client.run(r.id, left))));
    }
    return states;
  }

  async function status(job: Job, waitSecs: number, extra: Json = {}) {
    const client = apify();
    const states = await runStates(client, job.runs, waitSecs);
    const p = await prices(client);
    const spent = cost(merge(...states.map((s) => s.chargedEvents)), p);
    const runs = states.map((s, i) => ({
      role: job.runs[i].role,
      label: job.runs[i].label,
      status: s.status,
      seconds: s.runtimeSecs ?? null,
      message: s.statusMessage ?? null,
    }));
    const jobId = encodeJob(job);
    const pending = states.some((s) => !TERMINAL.has(s.status));
    const succeeded = states.filter((s) => s.status === "SUCCEEDED").length;
    if (pending) {
      return text({ job_id: jobId, kind: job.kind, status: "RUNNING", runs, charged_so_far_usd: spent, poll_after_s: 30, ...extra });
    }
    if (!succeeded) {
      return fail("The actor runs failed.", { job_id: jobId, kind: job.kind, runs, charged_usd: spent });
    }
    if (2 * succeeded + 2 > left()) {
      return fail(`The runs finished, but reading ${succeeded} datasets takes more requests than one call allows (${HOSTED_NOTE}). Call job_status(job_id) again (a fresh call has a full budget) or use the local server.`, { job_id: jobId, kind: job.kind, runs });
    }
    const result = await analyze(client, job, states);
    return text({
      job_id: jobId,
      kind: job.kind,
      status: succeeded === states.length ? "SUCCEEDED" : "PARTIAL",
      charged_usd: spent,
      ...(succeeded < states.length ? { failed_runs: runs.filter((r) => r.status !== "SUCCEEDED") } : {}),
      ...extra,
      result,
    });
  }

  async function load(client: Apify, runs: JobRun[], fields: string[]): Promise<Place[]> {
    const rows = await Promise.all(runs.map((r) => client.items<Place>(r.ds, { fields })));
    return rows.flat().filter((r) => r.place_id);
  }

  async function requireFinished(client: Apify, job: Job) {
    const states = await Promise.all(allRuns(job).map((r) => client.run(r.id, 0)));
    const pending = states.filter((s) => !TERMINAL.has(s.status));
    if (pending.length) throw new Error("This job is still running: call job_status(job_id) until it is SUCCEEDED.");
    return states;
  }

  // ---- analyses -----------------------------------------------------------------------

  const GRAPH_FIELDS = [...PLACE_FIELDS, "people_also_search"];

  async function analyze(client: Apify, job: Job, states: RunInfo[]): Promise<Json> {
    const ok = job.runs.filter((_r, i) => states[i].status === "SUCCEEDED");
    switch (job.kind) {
      case "competitor_graph": {
        const rows = await load(client, ok, GRAPH_FIELDS);
        const built = buildPasGraph(rows);
        const off = job.params.include_off_category === true;
        const comms = communitiesWithin(built.graph, off);
        let offNodes = 0;
        built.graph.forEachNode((_n, a) => {
          if (!a.in_category) offNodes++;
        });
        return {
          seeds: rows.length,
          nodes: built.graph.order,
          edges: built.graph.size,
          seed_categories: [...built.seedCategories],
          off_category_nodes: offNodes,
          seeds_without_pas: built.seedsWithoutPas,
          pas_far_dropped: built.farDropped, // PAS entries over 50 km from the listing place (other cities' branches), left out
          anchors: anchors(built.graph, { offCategory: off, limit: 10 }),
          communities: comms
            ? { count: comms.count, modularity: comms.modularity, list: comms.communities, contested: comms.contested }
            : { skipped: tooBigNote(built.graph) },
          notes: [
            "anchors = places listed in the most PAS panels (the ones customers compare)",
            "communities come from Louvain on the PAS graph; name them from their members and categories",
            off ? "off-category places included" : "off-category places (other categories than the seeds) left out; include_off_category=true keeps them",
          ],
          next: ["alternatives(job_id, place_id)", "export_graph(job_id, format: cypher|graphml|json|mermaid)"],
        };
      }
      case "territory_leads": {
        const rows = await load(client, ok, [...PLACE_FIELDS, "gridCell"]);
        const n = Number(job.params.preview ?? 10);
        const p = await prices(client);
        return {
          summary: territorySummary(rows),
          join_keys: keyCoverage(rows),
          preview_lowest_rated: pickLeads(rows, { pick: "lowest_rated", n, minReviews: 20 }).map(compactPlace),
          // per lead (10 competitors each) plus a fixed part per enrich_leads call, so a small top_n can be priced
          enrich_cost_usd: {
            per_lead: cost({ place_scraped: 1, pas_place_scraped: 10 }, p),
            fixed: cost({ "apify-actor-start": 2, search_session_started: 1 }, p),
            example_5_leads: cost({ "apify-actor-start": 2, place_scraped: 5, pas_place_scraped: 50, search_session_started: 1 }, p),
          },
          next: ["enrich_leads(job_id, pick: lowest_rated|most_reviewed|no_website|fewest_reviews)", "find_places(job_id, ...)", "match_entities(job_id, rows)"],
        };
      }
      case "enrich_leads": {
        const rows = await load(client, ok, GRAPH_FIELDS);
        const scored = rows.map((r) => scoreLead(r, new Set(categoriesOf(r))));
        scored.sort((a, b) => (b.outreach_score ?? -1) - (a.outreach_score ?? -1));
        return {
          leads: scored.length,
          without_pas: scored.filter((s) => !s.competitors.length).map((s) => s.lead.name),
          scoring: "outreach_score 0-100: 70 points for trailing competitors' median rating (0.5 stars or more = full), 30 for review volume (half their median or less = full). Competitors = in-category PAS places when 3+ exist.",
          ranked: scored,
        };
      }
      case "site_selection": {
        const fields = [...PLACE_FIELDS, "popular_times", "nearby_anchor", "nearby_anchor_place_id", "nearby_anchor_coordinates"];
        const labels = [...new Set(ok.map((r) => r.label ?? r.role))];
        const reports = [];
        for (const label of labels) {
          const rows = (await Promise.all(ok.filter((r) => (r.label ?? r.role) === label).map((r) => client.items<Place>(r.ds, { fields }))))
            .flat()
            .filter((x) => x.place_id);
          const seen = new Set<string>();
          const unique = rows.filter((x) => !seen.has(x.place_id) && seen.add(x.place_id));
          const rep = candidateReport(label, unique, { maxDistanceM: Number(job.params.radius_km ?? 3) * 1000 });
          reports.push({
            ...rep,
            competitors: rep.competitors.slice(0, 15),
            busyness_curve: job.params.include_curve ? rep.busyness_curve : undefined,
          });
        }
        return {
          candidates: reports,
          shared_competitors: overlap(reports),
          notes: [
            "saturation_index = median over competitors of their mean occupancy in open hours (0-100, Google's popular times)",
            "popular times exist only for some places: check popular_times_coverage",
            "distances are straight-line from the candidate; walk_times(job_id) adds walking routes",
          ],
          next: [
            "walk_times(job_id, nearest): new runs, about $0.006 per route",
            "review_responses(places: competitor place_ids): new runs, about $0.05 per place at 100 reviews",
            "find_places(job_id, ...): free, filters what this job collected",
          ],
        };
      }
      case "walk_times": {
        const routes = await Promise.all(
          ok.map(async (r) => {
            const [row] = await client.items<any>(r.ds, { fields: ["distance_meters", "duration_seconds", "duration_text", "travel_mode"] });
            return { label: r.label ?? "", ...(row ?? {}) };
          }),
        );
        const byCandidate = new Map<string, Json[]>();
        for (const r of routes) {
          const [candidate, rest] = r.label.split(" -> ");
          byCandidate.set(candidate, [
            ...(byCandidate.get(candidate) ?? []),
            { to: rest, minutes: r.duration_seconds ? round(r.duration_seconds / 60, 1) : null, meters: r.distance_meters ?? null },
          ]);
        }
        return {
          travel_mode: job.params.travel_mode,
          candidates: [...byCandidate.entries()].map(([candidate, list]) => ({
            candidate,
            routes: list.sort((a, b) => Number(a.minutes ?? 1e9) - Number(b.minutes ?? 1e9)),
            within_10_min: list.filter((x) => Number(x.minutes) <= 10).length,
            within_20_min: list.filter((x) => Number(x.minutes) <= 20).length,
          })),
        };
      }
      case "review_responses": {
        const rows = await load(client, ok, [...PLACE_FIELDS, "reviews"]);
        const finished = Math.max(...states.map((s) => Date.parse(s.finishedAt ?? "") || Date.now()));
        const reports = rows.map((r) => locationReport(r, finished, { lowStars: Number(job.params.low_stars ?? 3) }));
        return {
          rollup: rollup(reports),
          locations: reports,
          notes: [
            "Google gives the response time only as '3 weeks ago' at crawl time: latency is bucketed, 'uncertain' when the range spans two buckets",
            "an edited response counts from its edit, so its latency is an upper bound",
          ],
        };
      }
    }
  }

  // ---- run-starting tools ---------------------------------------------------------------

  server.registerTool(
    "competitor_graph",
    {
      title: "Competitor knowledge graph",
      description:
        "Search a category in an area and build the graph of places Google shows under 'People also search for' next to each result. Returns the category anchors (places most often listed: the ones customers compare) and communities (brand neighbourhoods). Slow (5-15 min) and the costliest tool: about $0.002 per place + $0.003 per competitor entry.",
      inputSchema: {
        query: z.string().min(2).describe("What to search, e.g. 'coffee shop'"),
        location: z.string().min(2).describe("Area, e.g. 'Austin, TX' or 'lat,lng'"),
        max_places: z.number().int().min(5).max(60).optional().describe("Seed places from the search (default 30)"),
        competitors_per_place: z.number().int().min(4).max(24).optional().describe("PAS entries per place (default 10; Google shows up to 24)"),
        include_off_category: z.boolean().optional().describe("Keep PAS places of other categories in the analysis (default false)"),
        language: z.string().optional().describe("Google language code (default en)"),
        max_cost_usd: maxCostArg,
        wait_s: waitArg,
      },
      annotations: { title: "Competitor knowledge graph", ...RUN_TOOL },
    },
    async (a) => {
      try {
        const n = a.max_places ?? 30;
        const k = a.competitors_per_place ?? 10;
        const spec: RunSpec = {
          input: {
            mode: "search",
            searchQuery: a.query,
            location: a.location,
            maxResults: n,
            includePeopleAlsoSearch: true,
            maxPeopleAlsoSearch: k,
            resolvePeopleAlsoSearch: true,
            language: a.language ?? "en",
          },
          memoryMb: 2048,
          role: "seeds",
          events: { "apify-actor-start": starts(2048), place_scraped: n, pas_place_scraped: n * k, search_session_started: 1 },
        };
        return await startJob("competitor_graph", [spec], { query: a.query, location: a.location, include_off_category: a.include_off_category ?? false }, a.max_cost_usd, a.wait_s);
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  server.registerTool(
    "territory_leads",
    {
      title: "Territory leads (grid search)",
      description:
        "Every business of a kind in an area: the area is split into a grid so results go past Google's ~120-per-search cap, deduplicated by place id; only places inside the radius are kept and charged. max_places counts those, so it caps cost. Returns a summary (categories, ratings, contact coverage), the lowest-rated leads and join-key coverage. Then enrich_leads adds each lead's competitors. Takes 5-15 min for ~25 cells.",
      inputSchema: {
        query: z.string().min(2).describe("e.g. 'dentist'"),
        location: z.string().min(2).describe("City or 'lat,lng' at the centre of the area"),
        radius_km: z.number().min(1).max(50).optional().describe("Search radius (default 10)"),
        cell_km: z.number().min(0.5).max(10).optional().describe("Grid cell size (default 2; 0.5-1 in dense downtowns, 3-5 in suburbs)"),
        max_cells: z.number().int().min(1).max(200).optional().describe("Cap on grid cells (default 25)"),
        max_places: z.number().int().min(10).max(2000).optional().describe("Cap on places (default 500)"),
        language: z.string().optional(),
        max_cost_usd: maxCostArg,
        wait_s: waitArg,
      },
      annotations: { title: "Territory leads (grid search)", ...RUN_TOOL },
    },
    async (a) => {
      try {
        const cells = a.max_cells ?? 25;
        const n = a.max_places ?? 500;
        const spec: RunSpec = {
          input: {
            mode: "search",
            searchQuery: a.query,
            location: a.location,
            enableGridSearch: true,
            gridCellSizeKm: a.cell_km ?? 2,
            gridSearchRadiusKm: a.radius_km ?? 10,
            gridMaxCells: cells,
            maxResults: n,
            scrapePlaceDetails: true,
            language: a.language ?? "en",
          },
          memoryMb: 1024,
          role: "grid",
          events: { "apify-actor-start": 1, grid_cell_searched: cells, place_scraped: n },
        };
        return await startJob("territory_leads", [spec], { query: a.query, location: a.location }, a.max_cost_usd, a.wait_s);
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  server.registerTool(
    "enrich_leads",
    {
      title: "Enrich leads with their competitors",
      description:
        "For leads picked from a finished territory_leads job, read who Google lists under 'People also search for' and score each lead against those competitors (rating gap, review share). 'lowest_rated' (default) finds places trailing their competitors. About $0.03 per lead with 10 competitors.",
      inputSchema: {
        job_id: z.string().describe("A finished territory_leads job"),
        pick: z.enum(["lowest_rated", "most_reviewed", "no_website", "fewest_reviews"]).optional().describe("Which leads (default lowest_rated)"),
        top_n: z.number().int().min(1).max(50).optional().describe("How many leads (default 20)"),
        min_reviews: z.number().int().min(0).optional().describe("Ignore places with fewer reviews (default 20)"),
        categories: z.array(z.string()).optional().describe("Only these categories, e.g. ['Dentist', 'Cosmetic dentist']"),
        place_ids: z.array(z.string()).optional().describe("Enrich exactly these places instead of picking"),
        competitors_per_place: z.number().int().min(4).max(24).optional().describe("Default 10"),
        max_cost_usd: maxCostArg,
        wait_s: waitArg,
      },
      annotations: { title: "Enrich leads with their competitors", ...RUN_TOOL },
    },
    async (a) => {
      try {
        const base = decodeJob(a.job_id);
        if (base.kind !== "territory_leads") return fail("enrich_leads needs a territory_leads job_id.");
        const client = apify();
        await requireFinished(client, base);
        let ids = a.place_ids ?? [];
        if (!ids.length) {
          const rows = await load(client, base.runs, [...PLACE_FIELDS]);
          ids = pickLeads(rows, {
            pick: (a.pick ?? "lowest_rated") as LeadPick,
            n: a.top_n ?? 20,
            minReviews: a.min_reviews ?? 20,
            categories: a.categories,
          }).map((r) => r.place_id);
        }
        if (!ids.length) return fail("No leads match those filters.");
        const k = a.competitors_per_place ?? 10;
        const spec: RunSpec = {
          input: { mode: "placeDetails", places: ids, includePeopleAlsoSearch: true, maxPeopleAlsoSearch: k, resolvePeopleAlsoSearch: true },
          memoryMb: 2048,
          role: "leads",
          events: { "apify-actor-start": starts(2048), place_scraped: ids.length, pas_place_scraped: ids.length * k, search_session_started: 1 },
        };
        const stripped: Job = { ...base, base: undefined };
        return await startJob("enrich_leads", [spec], { pick: a.pick ?? "lowest_rated" }, a.max_cost_usd, a.wait_s, stripped);
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  server.registerTool(
    "site_selection",
    {
      title: "Site selection with busyness data",
      description:
        "Compare candidate locations for a new business: for each candidate address, the nearby competitors of that kind, their distance, rating, and Google popular times (hourly busyness 0-100, typical visit length). Returns competitor counts by radius, a saturation index, busiest slots and competitors shared between candidates. About $0.17 per candidate, 3-5 min.",
      inputSchema: {
        candidates: z.array(z.string().min(3)).min(1).max(5).describe("Candidate addresses (or place names)"),
        category: z.string().min(2).describe("The kind of business, e.g. 'gym', 'coffee shop'"),
        radius_km: z.number().min(0.2).max(20).optional().describe("Trade area radius around each candidate (default 3)"),
        wider: z.boolean().optional().describe("Read 40 places from the wider search instead of 20 (more cost)"),
        include_curve: z.boolean().optional().describe("Include the hour-by-hour busyness curve per candidate (verbose)"),
        language: z.string().optional(),
        max_cost_usd: maxCostArg,
        wait_s: waitArg,
      },
      annotations: { title: "Site selection with busyness data", ...RUN_TOOL },
    },
    async (a) => {
      try {
        const wide = a.wider ? 40 : 20;
        // nearby: the tight ring around the address (and its coordinates);
        // search: the wider area, which nearby misses when lodging crowds it
        const specs: RunSpec[] = a.candidates.flatMap((c) => [
          {
            input: { mode: "nearby", searchQuery: a.category, nearbyAnchor: c, maxResults: 20, includePopularTimes: true, language: a.language ?? "en" },
            memoryMb: 2048,
            role: "candidate",
            label: c,
            events: { "apify-actor-start": starts(2048), place_scraped: 20, popular_times_scraped: 20, search_session_started: 1 },
          },
          {
            input: { mode: "search", searchQuery: a.category, location: c, maxResults: wide, includePopularTimes: true, language: a.language ?? "en" },
            memoryMb: 2048,
            role: "candidate_wide",
            label: c,
            events: { "apify-actor-start": starts(2048), place_scraped: wide, popular_times_scraped: wide, search_session_started: 1 },
          },
        ]);
        return await startJob("site_selection", specs, { category: a.category, include_curve: a.include_curve ?? false, radius_km: a.radius_km ?? 3 }, a.max_cost_usd, a.wait_s);
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  server.registerTool(
    "walk_times",
    {
      title: "Walking times to nearest competitors",
      description:
        "For a finished site_selection job: walking (or driving/cycling) times from each candidate to its nearest competitors, one route per pair. About $0.006 per route.",
      inputSchema: {
        job_id: z.string().describe("A finished site_selection job"),
        nearest: z.number().int().min(1).max(8).optional().describe("Competitors per candidate (default 4)"),
        travel_mode: z.enum(["walking", "driving", "bicycling"]).optional().describe("Default walking"),
        max_cost_usd: maxCostArg,
        wait_s: waitArg,
      },
      annotations: { title: "Walking times to nearest competitors", ...RUN_TOOL },
    },
    async (a) => {
      try {
        const base = decodeJob(a.job_id);
        if (base.kind !== "site_selection") return fail("walk_times needs a site_selection job_id.");
        const client = apify();
        await requireFinished(client, base);
        const mode = a.travel_mode ?? "walking";
        const specs: RunSpec[] = [];
        const labels = [...new Set(base.runs.map((r) => r.label ?? r.role))];
        for (const label of labels) {
          const rows = (
            await Promise.all(
              base.runs
                .filter((r) => (r.label ?? r.role) === label)
                .map((r) => client.items<Place>(r.ds, { fields: [...PLACE_FIELDS, "nearby_anchor_coordinates"] })),
            )
          )
            .flat()
            .filter((x) => x.place_id);
          const seen = new Set<string>();
          const unique = rows.filter((x) => !seen.has(x.place_id) && seen.add(x.place_id));
          const anchor = unique.find((x) => x.nearby_anchor_coordinates)?.nearby_anchor_coordinates;
          const origin = anchor ? `${anchor.lat},${anchor.lng}` : label;
          for (const c of nearest(unique, a.nearest ?? 4)) {
            specs.push({
              input: { mode: "directions", origin, destination: c.address ?? `${c.coordinates!.lat},${c.coordinates!.lng}`, travelMode: mode },
              memoryMb: 512,
              role: "route",
              label: `${label} -> ${c.name}`,
              events: { "apify-actor-start": 1, route_scraped: 1 },
            });
          }
        }
        if (!specs.length) return fail("No competitors with coordinates in that job.");
        return await startJob("walk_times", specs, { travel_mode: mode }, a.max_cost_usd, a.wait_s, { ...base, base: undefined });
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  server.registerTool(
    "review_responses",
    {
      title: "Review response tracking",
      description:
        "Who answers their customers: for a list of places (Maps URLs, place ids or 'name + city'), or a search, read the newest reviews and report reply rate, reply rate on low ratings, response-time buckets, and the lowest-rated unanswered reviews to escalate. About $0.05 per location at 100 reviews.",
      inputSchema: {
        places: z.array(z.string()).max(50).optional().describe("Google Maps URLs, place ids (0x…:0x…) or names with city"),
        query: z.string().optional().describe("Or: a search (e.g. a brand name) …"),
        location: z.string().optional().describe("… in this area"),
        max_places: z.number().int().min(1).max(50).optional().describe("For a search (default 10)"),
        reviews_per_place: z.number().int().min(10).max(500).optional().describe("Newest reviews per place (default 100)"),
        low_stars: z.number().int().min(1).max(4).optional().describe("Ratings at or below this count as low (default 3)"),
        language: z.string().optional(),
        max_cost_usd: maxCostArg,
        wait_s: waitArg,
      },
      annotations: { title: "Review response tracking", ...RUN_TOOL },
    },
    async (a) => {
      try {
        const per = a.reviews_per_place ?? 100;
        let input: Json;
        let n: number;
        if (a.places?.length) {
          n = a.places.length;
          input = { mode: "placeDetails", places: a.places };
        } else if (a.query && a.location) {
          n = a.max_places ?? 10;
          input = { mode: "search", searchQuery: a.query, location: a.location, maxResults: n };
        } else {
          return fail("Give places, or query + location.");
        }
        const spec: RunSpec = {
          input: { ...input, includeReviews: true, maxReviewsPerPlace: per, reviewsSort: "newest", language: a.language ?? "en" },
          memoryMb: 1024,
          role: "places",
          events: { "apify-actor-start": 1, place_scraped: n, review_scraped: n * per },
        };
        return await startJob("review_responses", [spec], { low_stars: a.low_stars ?? 3 }, a.max_cost_usd, a.wait_s);
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  // ---- job and data tools -----------------------------------------------------------------

  server.registerTool(
    "job_status",
    {
      title: "Job status and results",
      description: "Status of a job; when its runs have finished, the job's analysis. Waits up to wait_s seconds for running jobs.",
      inputSchema: { job_id: z.string(), wait_s: waitArg },
      annotations: { title: "Job status and results", ...READ_TOOL },
    },
    async (a) => {
      try {
        return await status(decodeJob(a.job_id), a.wait_s ?? defaultWait);
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  server.registerTool(
    "find_places",
    {
      title: "Find places in a job's data",
      description:
        "Filter the places a finished job collected: text, category, rating, reviews, website/phone, open at a time of day, distance from a point. Free (no new runs). Use it to answer questions like 'late-night dentists near downtown', then alternatives() for similar places.",
      inputSchema: {
        job_id: z.string(),
        text: z.string().optional().describe("Substring of name, category or address"),
        category: z.string().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_rating: z.number().min(0).max(5).optional(),
        min_reviews: z.number().int().min(0).optional(),
        has_website: z.boolean().optional(),
        has_phone: z.boolean().optional(),
        open_at: z.string().regex(/^\d{1,2}:\d{2}$/).optional().describe("24h time, e.g. '21:00'"),
        open_days: z.array(z.string()).optional().describe("Days for open_at, e.g. ['friday'] (default any day)"),
        near: z.object({ lat: z.number(), lng: z.number(), radius_m: z.number().positive() }).optional(),
        sort: z.enum(["rating", "reviews", "distance", "name"]).optional(),
        limit: z.number().int().min(1).max(100).optional().describe("Default 20"),
      },
      annotations: { title: "Find places in a job's data", ...READ_TOOL },
    },
    async (a) => {
      try {
        const job = decodeJob(a.job_id);
        const client = apify();
        await requireFinished(client, job);
        const runs = allRuns(job).filter((r) => r.role !== "route");
        const hasReviews = job.kind === "review_responses";
        const rows = await load(client, runs, [...PLACE_FIELDS, "opening_hours", ...(hasReviews ? ["reviews"] : [])]);
        const seen = new Set<string>();
        let out = rows.filter((r) => !seen.has(r.place_id) && seen.add(r.place_id) && !isRental(r));
        const t = a.text?.toLowerCase();
        if (t) out = out.filter((r) => [r.name, r.category, r.address].some((x) => x?.toLowerCase().includes(t)));
        if (a.category) out = out.filter((r) => categoriesOf(r).includes(a.category!.toLowerCase()));
        if (a.min_rating !== undefined) out = out.filter((r) => (r.rating ?? 0) >= a.min_rating!);
        if (a.max_rating !== undefined) out = out.filter((r) => r.rating != null && r.rating <= a.max_rating!);
        if (a.min_reviews !== undefined) out = out.filter((r) => (r.review_count ?? 0) >= a.min_reviews!);
        if (a.has_website !== undefined) out = out.filter((r) => !!r.website === a.has_website);
        if (a.has_phone !== undefined) out = out.filter((r) => !!r.phone === a.has_phone);
        if (a.open_at) {
          const [h, m] = a.open_at.split(":").map(Number);
          out = out.filter((r) => openAt(r, h * 60 + m, a.open_days) === true);
        }
        const dist = (r: Place) => (a.near && r.coordinates ? haversineM(a.near as LatLng, r.coordinates) : null);
        if (a.near) out = out.filter((r) => (dist(r) ?? Infinity) <= a.near!.radius_m);
        const sort = a.sort ?? (a.near ? "distance" : "rating");
        out.sort((x, y) =>
          sort === "rating"
            ? (y.rating ?? 0) - (x.rating ?? 0) || (y.review_count ?? 0) - (x.review_count ?? 0)
            : sort === "reviews"
              ? (y.review_count ?? 0) - (x.review_count ?? 0)
              : sort === "distance"
                ? (dist(x) ?? Infinity) - (dist(y) ?? Infinity)
                : x.name.localeCompare(y.name),
        );
        const total = out.length;
        return text({
          matches: total,
          places: out.slice(0, a.limit ?? 20).map((r) => ({
            ...compactPlace(r),
            distance_m: dist(r),
            hours: r.opening_hours?.schedule ?? null,
            newest_reviews: r.reviews?.slice(0, 2).map((v) => ({ rating: v.rating, text: v.text?.slice(0, 200) ?? null, published_at: v.published_at })),
          })),
        });
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  async function graphOf(client: Apify, job: Job) {
    const runs = allRuns(job).filter((r) => r.role === "seeds" || r.role === "leads");
    if (!runs.length) throw new Error("This job has no People Also Search For data: use a competitor_graph or enrich_leads job.");
    return buildPasGraph(await load(client, runs, GRAPH_FIELDS));
  }

  server.registerTool(
    "alternatives",
    {
      title: "Alternatives to a place (graph neighbours)",
      description:
        "Places connected to one place along 'People also search for' edges in a finished competitor_graph or enrich_leads job: the places customers consider instead. hops=2 widens the circle. Free.",
      inputSchema: {
        job_id: z.string(),
        place_id: z.string().describe("A place_id from the job's results"),
        hops: z.number().int().min(1).max(2).optional().describe("Default 1"),
        limit: z.number().int().min(1).max(50).optional().describe("Default 15"),
      },
      annotations: { title: "Alternatives to a place", ...READ_TOOL },
    },
    async (a) => {
      try {
        const job = decodeJob(a.job_id);
        const client = apify();
        await requireFinished(client, job);
        const { graph } = await graphOf(client, job);
        if (!graph.hasNode(a.place_id)) return fail("That place_id is not in this job's graph.");
        // same graph as the job's summary, so community ids match competitor_graph's
        const comms = communitiesWithin(graph, job.params.include_off_category === true);
        const me = graph.getNodeAttributes(a.place_id);
        const near = neighbourhood(graph, a.place_id, a.hops ?? 1).slice(0, a.limit ?? 15);
        return text({
          place: { place_id: a.place_id, name: me.name, category: me.category, rating: me.rating, community: comms?.membership.get(a.place_id) ?? null },
          ...(comms ? {} : { note: tooBigNote(graph) }),
          alternatives: near.map((n) => {
            const x = graph.getNodeAttributes(n.place_id);
            return {
              place_id: n.place_id,
              name: x.name,
              category: x.category,
              rating: x.rating,
              review_count: x.review_count,
              address: x.address,
              hops: n.hops,
              why: [n.listed_by_it && "in its PAS list", n.lists_it && "lists it in PAS", comms && comms.membership.get(n.place_id) === comms.membership.get(a.place_id) && "same community"].filter(Boolean),
              distance_m: me.coordinates && x.coordinates ? haversineM(me.coordinates, x.coordinates) : null,
            };
          }),
        });
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  server.registerTool(
    "match_entities",
    {
      title: "Match CRM rows to places",
      description:
        "Join your own records (CRM, registry) to the places a finished job collected, on place id, phone, website domain, street address and name. Shared phones/domains (practices, chains) are flagged as ambiguous instead of guessed. Free.",
      inputSchema: {
        job_id: z.string(),
        rows: z
          .array(
            z.object({
              id: z.string().optional(),
              name: z.string().optional(),
              phone: z.string().optional(),
              website: z.string().optional(),
              address: z.string().optional(),
              place_id: z.string().optional(),
            }),
          )
          .min(1)
          .max(500),
      },
      annotations: { title: "Match CRM rows to places", ...READ_TOOL },
    },
    async (a) => {
      try {
        const job = decodeJob(a.job_id);
        const client = apify();
        await requireFinished(client, job);
        if (limits.matchRows !== undefined && a.rows.length > limits.matchRows) {
          return fail(`${a.rows.length} rows is over this server's ${limits.matchRows} rows per call (${HOSTED_NOTE}). Send them in batches of ${limits.matchRows}; the job_id stays valid.`);
        }
        const places = await load(client, allRuns(job).filter((r) => r.role !== "route"), PLACE_FIELDS);
        const { results, summary } = matchRows(places, a.rows as CrmRow[]);
        return text({ summary, join_keys: keyCoverage(places), results });
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  server.registerTool(
    "export_graph",
    {
      title: "Export the PAS graph",
      description:
        "Export a finished competitor_graph or enrich_leads job's graph: json (nodes/edges), graphml (Gephi, yEd), cypher (paste into Neo4j Browser or cypher-shell), mermaid (small graphs). Nodes carry their community (same ids as competitor_graph). focus_place_id exports one place's neighbourhood only, e.g. a mermaid diagram of a shop and its competitors. Free.",
      inputSchema: {
        job_id: z.string(),
        format: z.enum(["json", "graphml", "cypher", "mermaid"]),
        include_off_category: z.boolean().optional().describe("Default: the job's setting (false)"),
        focus_place_id: z.string().optional().describe("Only this place and its neighbours"),
        focus_hops: z.number().int().min(1).max(2).optional().describe("Neighbourhood size for focus_place_id (default 1)"),
      },
      annotations: { title: "Export the PAS graph", ...READ_TOOL },
    },
    async (a) => {
      try {
        const job = decodeJob(a.job_id);
        const client = apify();
        await requireFinished(client, job);
        const { graph } = await graphOf(client, job);
        const off = a.include_off_category ?? job.params.include_off_category === true;
        const membership = communitiesWithin(graph, off)?.membership; // export without communities over budget
        let focus: { center: string; members: Set<string> } | undefined;
        if (a.focus_place_id) {
          if (!graph.hasNode(a.focus_place_id)) return fail("focus_place_id is not in this job's graph.");
          const members = new Set(neighbourhood(graph, a.focus_place_id, a.focus_hops ?? 1).map((n) => n.place_id));
          focus = { center: a.focus_place_id, members };
        }
        return { content: [{ type: "text" as const, text: exportGraph(graph, a.format as ExportFormat, { offCategory: off, membership, focus }) }] };
      } catch (e) {
        return fail(String((e as Error).message));
      }
    },
  );

  return server;
}
