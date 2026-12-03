/**
 * placegraph-mcp on Cloudflare Workers: Streamable HTTP at /mcp, stateless.
 *
 * Each request builds a server for the caller's own Apify token, taken from
 * `Authorization: Bearer <token>`; the token is never stored or logged. Jobs
 * are stateless already (the job id carries the run ids), so any request can
 * land on any isolate.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { createServer, VERSION, type Limits, type ServerOptions } from "./server.js";

/**
 * Cloudflare's free plan: 10 ms CPU and 50 subrequests per request. Measured
 * 2026-12-03: a 213-place / 505-edge graph's analysis took 17 ms CPU and ran;
 * match_entities costs ~0.07 ms per row. Over these, tools degrade instead of
 * being cut off (error 1102).
 */
export const HOSTED_LIMITS: Limits = { subrequests: 45, graphEdges: 600, matchRows: 100 };

export interface Env {
  /** Seconds a run-starting tool waits before returning a job id (default 45). */
  DEFAULT_WAIT_S?: string;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id",
  "access-control-expose-headers": "mcp-session-id",
  "access-control-max-age": "86400",
};

function withCors(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}

export function bearer(request: Request): string | undefined {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get("authorization") ?? "");
  return m?.[1];
}

const INFO = `placegraph-mcp ${VERSION}

MCP server (Streamable HTTP) at /mcp: Google Maps as a knowledge graph.
Send your Apify API token as "Authorization: Bearer <token>"; runs are billed to your Apify account.

Claude Code:
  claude mcp add --transport http placegraph <this-origin>/mcp --header "Authorization: Bearer apify_api_..."

Source, docs and costs: https://github.com/0xlearner/placegraph-mcp
`;

export async function handle(request: Request, env: Env = {}, fetchImpl?: ServerOptions["fetch"]): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (url.pathname === "/" && request.method === "GET") {
    return new Response(INFO.replaceAll("<this-origin>", url.origin), { headers: { "content-type": "text/plain; charset=utf-8", ...CORS } });
  }
  if (url.pathname === "/health") return new Response("ok", { headers: CORS });
  if (url.pathname !== "/mcp") return new Response("Not found: the MCP endpoint is /mcp", { status: 404, headers: CORS });

  // stateless: no server-initiated stream to keep open
  if (request.method === "GET" || request.method === "DELETE") {
    return withCors(Response.json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed (stateless server: POST only)" }, id: null }, { status: 405, headers: { allow: "POST" } }));
  }

  const token = bearer(request);
  const server = createServer({ token: () => token, fetch: fetchImpl, defaultWaitSecs: Number(env.DEFAULT_WAIT_S ?? 45), limits: HOSTED_LIMITS });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return withCors(await transport.handleRequest(request));
  } finally {
    // the JSON response is complete here (enableJsonResponse), so nothing is cut short
    await server.close();
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env);
  },
};
