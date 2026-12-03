/** Host limits (the free Cloudflare Worker): tools degrade instead of being cut off. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

import { createServer, type Limits } from "../src/server.js";
import { fakeApify, type FakeApify } from "./helpers.js";

async function connect(limits: Limits, status = "SUCCEEDED") {
  const apify: FakeApify = fakeApify();
  apify.status = status;
  const server = createServer({ token: () => "test-token", fetch: apify.fetch, defaultWaitSecs: 0, limits });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown>) => {
    const res: any = await client.callTool({ name, arguments: args });
    const raw = res.content[0].text as string;
    let body: any = raw;
    try {
      body = JSON.parse(raw);
    } catch {}
    return { error: !!res.isError, body, raw };
  };
  return { apify, call };
}

describe("host limits", () => {
  it("skips communities over the edge budget but keeps anchors, alternatives and exports", async () => {
    const { call } = await connect({ graphEdges: 50 });
    const g = await call("competitor_graph", { query: "coffee shop", location: "Austin, TX" });
    expect(g.error).toBe(false);
    expect(g.body.result.anchors.length).toBeGreaterThan(3);
    expect(g.body.result.communities.skipped).toMatch(/over this server's 50-edge budget/);
    const top = g.body.result.anchors[0].place_id;
    const alt = await call("alternatives", { job_id: g.body.job_id, place_id: top });
    expect(alt.body.alternatives.length).toBeGreaterThan(3);
    expect(alt.body.note).toMatch(/communities skipped/);
    const cy = await call("export_graph", { job_id: g.body.job_id, format: "cypher" });
    expect(cy.error).toBe(false);
    expect(cy.raw).toContain("PEOPLE_ALSO_SEARCH");
    expect(cy.raw).not.toContain("p.community");
  });

  it("stops polling before the request budget runs out and hands back the job id", async () => {
    const { call } = await connect({ subrequests: 12 }, "RUNNING");
    const t0 = Date.now();
    const r = await call("competitor_graph", { query: "coffee shop", location: "Austin, TX", wait_s: 30 });
    expect(r.error).toBe(false);
    expect(r.body.status).toBe("RUNNING");
    expect(r.body.job_id).toMatch(/^pg1_/);
    expect(Date.now() - t0).toBeLessThan(5000); // didn't spin until the 30 s deadline
  });

  it("refuses a job that needs more runs than one call can start", async () => {
    const { apify, call } = await connect({ subrequests: 20 });
    const candidates = Array.from({ length: 5 }, (_, i) => `${i + 1} Main St, Austin, TX`);
    const r = await call("site_selection", { candidates, category: "gym" });
    expect(r.error).toBe(true);
    expect(r.raw).toMatch(/actor runs, more than one call can start/);
    expect(apify.started.length).toBe(0);
  });

  it("asks for CRM rows in batches over the row cap", async () => {
    const { call } = await connect({ matchRows: 2 });
    const t = await call("territory_leads", { query: "dentist", location: "Austin, TX" });
    const rows = [{ name: "A" }, { name: "B" }, { name: "C" }];
    const r = await call("match_entities", { job_id: t.body.job_id, rows });
    expect(r.error).toBe(true);
    expect(r.raw).toMatch(/batches of 2/);
  });
});
