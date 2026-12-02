import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { Place } from "../src/util.js";

export function fixture<T = Place[]>(name: string): T {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.json`, import.meta.url)), "utf8"));
}

export const META = fixture<{ reviews_newest_finished_at: string }>("meta");

/** Which fixture a run input would produce. */
function datasetFor(input: any): string {
  if (input.mode === "directions") return "route_walking";
  if (input.mode === "nearby") return /anderson/i.test(input.nearbyAnchor) ? "gyms_anderson" : "gyms_lamar";
  if (input.mode === "search" && input.searchQuery === "gym") return "gyms_lamar_wide";
  if (input.includeReviews) return "reviews_newest";
  if (input.mode === "placeDetails") return "dentist_leads_pas";
  if (input.enableGridSearch) return "dentists_grid";
  return "coffee_pas";
}

export interface FakeApify {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  started: { input: any; query: URLSearchParams }[];
  /** Status the next runs report (RUNNING to test polling). */
  status: string;
  /** Username the token belongs to (the actor owner is "nextgensda"). */
  me: string;
}

export function fakeApify(): FakeApify {
  const runs = new Map<string, { ds: string; input: any }>();
  const state: FakeApify = {
    started: [],
    status: "SUCCEEDED",
    me: "someone",
    fetch: async (url, init) => {
      const u = new URL(url);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (!String((init?.headers as any)?.authorization ?? "").startsWith("Bearer test-token")) return json({ error: { message: "bad token" } }, 401);
      let m: RegExpMatchArray | null;
      if (init?.method === "POST" && (m = u.pathname.match(/^\/v2\/acts\/([^/]+)\/runs$/))) {
        const input = JSON.parse(String(init.body));
        const id = `run${runs.size + 1}`;
        runs.set(id, { ds: datasetFor(input), input });
        state.started.push({ input, query: u.searchParams });
        return json({ data: { id, status: "READY", defaultDatasetId: `ds-${id}` } }, 201);
      }
      if ((m = u.pathname.match(/^\/v2\/actor-runs\/([^/]+)$/))) {
        const run = runs.get(m[1]);
        if (!run) return json({ error: { message: "not found" } }, 404);
        return json({
          data: {
            id: m[1],
            status: state.status,
            defaultDatasetId: `ds-${m[1]}`,
            finishedAt: state.status === "SUCCEEDED" ? META.reviews_newest_finished_at : null,
            chargedEventCounts: { "apify-actor-start": 1, place_scraped: 3 },
            stats: { runTimeSecs: 12 },
          },
        });
      }
      if ((m = u.pathname.match(/^\/v2\/datasets\/ds-([^/]+)\/items$/))) {
        const run = runs.get(m[1])!;
        let rows: any[] = fixture<any[]>(run.ds);
        const fields = u.searchParams.get("fields")?.split(",");
        if (fields) rows = rows.map((r) => Object.fromEntries(fields.filter((f) => f in r).map((f) => [f, r[f]])));
        const offset = Number(u.searchParams.get("offset") ?? 0);
        const limit = Number(u.searchParams.get("limit") ?? 1000);
        return json(rows.slice(offset, offset + limit));
      }
      if (u.pathname === "/v2/users/me") return json({ data: { username: state.me } });
      if (u.pathname.match(/^\/v2\/acts\/[^/]+$/)) {
        return json({
          data: {
            username: "nextgensda",
            pricingInfos: [
              {
                pricingModel: "PAY_PER_EVENT",
                startedAt: "2026-11-11T00:00:00Z",
                pricingPerEvent: { actorChargeEvents: { place_scraped: { eventPriceUsd: 0.002 }, "apify-actor-start": { eventPriceUsd: 0.001 } } },
              },
            ],
          },
        });
      }
      return json({ error: { message: `unhandled ${u.pathname}` } }, 404);
    },
  };
  return state;
}
