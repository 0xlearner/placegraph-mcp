/** Graph exports: JSON (nodes/edges), GraphML (Gephi, yEd), Cypher (Neo4j), Mermaid (small graphs). */

import { keep, type PasGraph } from "./graph.js";

export type ExportFormat = "json" | "graphml" | "cypher" | "mermaid";

const NODE_FIELDS = ["name", "category", "rating", "review_count", "address", "place_path", "maps_url", "phone", "website", "seed", "in_category"] as const;

function nodes(graph: PasGraph, ok: (n: string) => boolean, membership?: Map<string, number>) {
  const out: Record<string, unknown>[] = [];
  graph.forEachNode((n, a) => {
    if (!ok(n)) return;
    const row: Record<string, unknown> = { place_id: n };
    for (const f of NODE_FIELDS) row[f] = a[f];
    row.lat = a.coordinates?.lat ?? null;
    row.lng = a.coordinates?.lng ?? null;
    row.listed_by = graph.inDegree(n);
    if (membership) row.community = membership.get(n) ?? null;
    out.push(row);
  });
  return out;
}

function edges(graph: PasGraph, ok: (n: string) => boolean) {
  const out: { source: string; target: string; rank: number; weight: number }[] = [];
  graph.forEachEdge((_e, a, s, t) => {
    if (ok(s) && ok(t)) out.push({ source: s, target: t, rank: a.rank, weight: a.weight });
  });
  return out;
}

const xml = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const cypherString = (v: unknown) => (v === null || v === undefined ? "null" : typeof v === "string" ? `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'` : String(v));

export function exportGraph(
  graph: PasGraph,
  format: ExportFormat,
  opts: {
    offCategory?: boolean;
    membership?: Map<string, number>;
    maxMermaidNodes?: number;
    focus?: { center: string; members: Set<string> };
  } = {},
): string {
  const kept = keep(graph, opts.offCategory ?? false);
  // focus: a place and its neighbourhood; the centre stays even if it is off-category
  const f = opts.focus;
  const ok = f ? (n: string) => n === f.center || (f.members.has(n) && kept(n)) : kept;
  const ns = nodes(graph, ok, opts.membership);
  const es = edges(graph, ok);
  switch (format) {
    case "json":
      return JSON.stringify({ nodes: ns, edges: es });
    case "graphml": {
      const keys = Object.keys(ns[0] ?? { place_id: "" }).filter((k) => k !== "place_id");
      const type = (k: string) => (["rating", "lat", "lng"].includes(k) ? "double" : ["review_count", "listed_by", "community"].includes(k) ? "int" : ["seed", "in_category"].includes(k) ? "boolean" : "string");
      const lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<graphml xmlns="http://graphml.graphdrawing.org/xmlns">',
        ...keys.map((k) => `  <key id="${k}" for="node" attr.name="${k}" attr.type="${type(k)}"/>`),
        '  <key id="rank" for="edge" attr.name="rank" attr.type="int"/>',
        '  <key id="weight" for="edge" attr.name="weight" attr.type="double"/>',
        '  <graph id="people_also_search" edgedefault="directed">',
      ];
      for (const n of ns) {
        lines.push(`    <node id="${xml(n.place_id)}">`);
        for (const k of keys) if (n[k] !== null && n[k] !== undefined) lines.push(`      <data key="${k}">${xml(n[k])}</data>`);
        lines.push("    </node>");
      }
      es.forEach((e, i) => {
        lines.push(`    <edge id="e${i}" source="${xml(e.source)}" target="${xml(e.target)}"><data key="rank">${e.rank}</data><data key="weight">${e.weight}</data></edge>`);
      });
      lines.push("  </graph>", "</graphml>");
      return lines.join("\n");
    }
    case "cypher": {
      const lines = ["CREATE CONSTRAINT place_id IF NOT EXISTS FOR (p:Place) REQUIRE p.place_id IS UNIQUE;"];
      for (const n of ns) {
        const props = Object.entries(n)
          .filter(([k, v]) => k !== "place_id" && v !== null && v !== undefined)
          .map(([k, v]) => `p.${k} = ${cypherString(v)}`)
          .join(", ");
        lines.push(`MERGE (p:Place {place_id: ${cypherString(n.place_id)}})${props ? ` SET ${props}` : ""};`);
      }
      for (const e of es) {
        lines.push(
          `MATCH (a:Place {place_id: ${cypherString(e.source)}}), (b:Place {place_id: ${cypherString(e.target)}}) MERGE (a)-[r:PEOPLE_ALSO_SEARCH]->(b) SET r.rank = ${e.rank}, r.weight = ${e.weight};`,
        );
      }
      return lines.join("\n");
    }
    case "mermaid": {
      const max = opts.maxMermaidNodes ?? 60;
      if (ns.length > max) {
        throw new Error(`Mermaid is for small graphs: ${ns.length} nodes (limit ${max}). Use graphml or cypher, or filter in_category.`);
      }
      const id = new Map(ns.map((n, i) => [n.place_id as string, `n${i}`]));
      const label = (s: unknown) => String(s ?? "").replace(/["[\]]/g, "'");
      return [
        "graph LR",
        ...ns.map((n) => `  ${id.get(n.place_id as string)}["${label(n.name)}${n.rating ? ` ${n.rating}★` : ""}"]`),
        ...es.map((e) => `  ${id.get(e.source)} --> ${id.get(e.target)}`),
      ].join("\n");
    }
  }
}
