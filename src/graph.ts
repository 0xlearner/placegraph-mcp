/**
 * The People Also Search For (PAS) graph: places are nodes, "A's panel lists B"
 * is a directed edge A -> B weighted by B's position in A's list.
 */

import { DirectedGraph, UndirectedGraph } from "graphology";
import * as louvainModule from "graphology-communities-louvain";

// CommonJS package: Node's ESM interop and bundlers put the function in different places
interface Louvain {
  detailed(
    graph: UndirectedGraph,
    options: { getEdgeWeight?: string; rng?: () => number; resolution?: number },
  ): { communities: Record<string, number>; count: number; modularity: number };
}
const lm: any = louvainModule;
const louvain: Louvain =
  typeof lm.default === "function" ? lm.default : typeof lm.default?.default === "function" ? lm.default.default : lm;

import { categoriesOf, haversineM, median, round, seededRng, type LatLng, type PasEntry, type Place } from "./util.js";

export interface NodeAttrs {
  place_id: string;
  name: string;
  category: string | null;
  rating: number | null;
  review_count: number | null;
  address: string | null;
  coordinates: LatLng | null;
  place_path: string | null;
  maps_url: string | null;
  phone: string | null;
  website: string | null;
  seed: boolean; // came from the search itself (has its own PAS list)
  in_category: boolean; // its category is one of the seeds' categories
  pas_listed: number | null; // seeds: how many PAS entries the panel had
}

export interface EdgeAttrs {
  rank: number; // 0 = first in the source's list
  weight: number; // 2 for the first entry down to ~1 for the 24th
}

export type PasGraph = DirectedGraph<NodeAttrs, EdgeAttrs>;

export interface BuiltGraph {
  graph: PasGraph;
  seedCategories: Set<string>;
  seedsWithoutPas: string[];
  unresolved: number; // PAS entries without a place_id (joined by nothing)
  farDropped: number; // PAS entries beyond maxPasKm from the place listing them (a chain's branches in other cities)
}

function attrs(p: Place | PasEntry, seed: boolean, seedCats: Set<string>): NodeAttrs {
  const cats = categoriesOf(p as Place);
  return {
    place_id: p.place_id as string,
    name: p.name ?? "",
    category: p.category ?? null,
    rating: p.rating ?? null,
    review_count: p.review_count ?? null,
    address: p.address ?? null,
    coordinates: p.coordinates ?? null,
    place_path: p.place_path ?? null,
    maps_url: p.maps_url ?? null,
    phone: p.phone ?? null,
    website: p.website ?? null,
    seed,
    in_category: seed || cats.some((c) => seedCats.has(c)),
    pas_listed: seed ? ((p as Place).people_also_search?.length ?? 0) : null,
  };
}

export function buildPasGraph(rows: Place[], opts: { maxPasKm?: number } = {}): BuiltGraph {
  const maxM = (opts.maxPasKm ?? 50) * 1000;
  const seeds = rows.filter((r) => r.place_id);
  const seedCategories = new Set(seeds.flatMap((s) => categoriesOf(s)));
  const graph: PasGraph = new DirectedGraph<NodeAttrs, EdgeAttrs>();
  for (const s of seeds) {
    if (graph.hasNode(s.place_id)) graph.mergeNodeAttributes(s.place_id, attrs(s, true, seedCategories));
    else graph.addNode(s.place_id, attrs(s, true, seedCategories));
  }
  let unresolved = 0;
  let farDropped = 0;
  const seedsWithoutPas: string[] = [];
  for (const s of seeds) {
    const pas = s.people_also_search ?? [];
    if (!pas.length) seedsWithoutPas.push(s.name);
    pas.forEach((p, rank) => {
      if (!p.place_id) {
        unresolved++;
        return;
      }
      if (p.place_id === s.place_id) return;
      if (s.coordinates && p.coordinates && haversineM(s.coordinates, p.coordinates) > maxM) {
        farDropped++;
        return;
      }
      if (!graph.hasNode(p.place_id)) graph.addNode(p.place_id, attrs(p, false, seedCategories));
      if (!graph.hasEdge(s.place_id, p.place_id)) {
        graph.addDirectedEdge(s.place_id, p.place_id, { rank, weight: 1 + (24 - Math.min(rank, 24)) / 24 });
      }
    });
  }
  return { graph, seedCategories, seedsWithoutPas, unresolved, farDropped };
}

/** Nodes kept for analysis: in-category ones unless `offCategory` is on. */
export function keep(graph: PasGraph, offCategory: boolean): (node: string) => boolean {
  return (node) => offCategory || graph.getNodeAttribute(node, "in_category");
}

export interface Anchor {
  place_id: string;
  name: string;
  category: string | null;
  rating: number | null;
  review_count: number | null;
  listed_by: number; // in-degree: how many panels list it
  weighted: number; // in-degree weighted by list position
  seed: boolean;
  in_category: boolean;
}

export function anchors(graph: PasGraph, opts: { offCategory?: boolean; limit?: number } = {}): Anchor[] {
  const ok = keep(graph, opts.offCategory ?? false);
  const out: Anchor[] = [];
  graph.forEachNode((node, a) => {
    if (!ok(node)) return;
    let weighted = 0;
    graph.forEachInEdge(node, (_e, ea) => {
      weighted += ea.weight;
    });
    const listedBy = graph.inDegree(node);
    if (!listedBy) return;
    out.push({
      place_id: node,
      name: a.name,
      category: a.category,
      rating: a.rating,
      review_count: a.review_count,
      listed_by: listedBy,
      weighted: round(weighted, 2) ?? 0,
      seed: a.seed,
      in_category: a.in_category,
    });
  });
  out.sort((x, y) => y.listed_by - x.listed_by || y.weighted - x.weighted);
  return out.slice(0, opts.limit ?? 10);
}

/** Undirected weighted copy (A->B and B->A add up), restricted to kept nodes. */
export function undirected(graph: PasGraph, ok: (n: string) => boolean): UndirectedGraph {
  const g = new UndirectedGraph();
  graph.forEachNode((n) => {
    if (ok(n)) g.addNode(n);
  });
  graph.forEachEdge((_e, ea, s, t) => {
    if (!ok(s) || !ok(t)) return;
    if (g.hasEdge(s, t)) g.updateEdgeAttribute(s, t, "weight", (w: number) => w + ea.weight);
    else g.addEdge(s, t, { weight: ea.weight });
  });
  g.forEachNode((n) => {
    if (g.degree(n) === 0) g.dropNode(n);
  });
  return g;
}

export interface Community {
  id: number;
  size: number;
  seeds: number;
  top_categories: { category: string; count: number }[];
  median_rating: number | null;
  members: { place_id: string; name: string; category: string | null; rating: number | null; listed_by: number }[];
}

export interface Communities {
  count: number;
  modularity: number;
  communities: Community[];
  membership: Map<string, number>;
  contested: { place_id: string; name: string; communities: number[] }[];
}

export function communities(
  graph: PasGraph,
  opts: { offCategory?: boolean; seed?: number; resolution?: number; membersPerCommunity?: number } = {},
): Communities {
  const g = undirected(graph, keep(graph, opts.offCategory ?? false));
  if (g.order < 3 || g.size < 2) {
    return { count: 0, modularity: 0, communities: [], membership: new Map(), contested: [] };
  }
  const res = louvain.detailed(g, {
    getEdgeWeight: "weight",
    rng: seededRng(opts.seed ?? 1),
    resolution: opts.resolution ?? 1,
  });
  // renumber by size, largest first
  const sizes = new Map<number, number>();
  for (const c of Object.values(res.communities)) sizes.set(c, (sizes.get(c) ?? 0) + 1);
  const order = [...sizes.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const renum = new Map(order.map((c, i) => [c, i + 1]));
  const membership = new Map<string, number>();
  for (const [n, c] of Object.entries(res.communities)) membership.set(n, renum.get(c)!);

  const groups = new Map<number, string[]>();
  for (const [n, c] of membership) groups.set(c, [...(groups.get(c) ?? []), n]);
  const list: Community[] = [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, nodes]) => {
      const cats = new Map<string, number>();
      for (const n of nodes) {
        const c = graph.getNodeAttribute(n, "category") ?? "unknown";
        cats.set(c, (cats.get(c) ?? 0) + 1);
      }
      const members = nodes
        .map((n) => {
          const a = graph.getNodeAttributes(n);
          return { place_id: n, name: a.name, category: a.category, rating: a.rating, listed_by: graph.inDegree(n) };
        })
        .sort((x, y) => y.listed_by - x.listed_by || (y.rating ?? 0) - (x.rating ?? 0));
      return {
        id,
        size: nodes.length,
        seeds: nodes.filter((n) => graph.getNodeAttribute(n, "seed")).length,
        top_categories: [...cats.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([category, count]) => ({ category, count })),
        median_rating: round(median(nodes.map((n) => graph.getNodeAttribute(n, "rating") ?? NaN)), 2),
        members: members.slice(0, opts.membersPerCommunity ?? 8),
      };
    });

  // contested: well-connected places whose neighbours split across communities
  const contested: Communities["contested"] = [];
  g.forEachNode((n) => {
    if (g.degree(n) < 4) return;
    const counts = new Map<number, number>();
    g.forEachNeighbor(n, (m) => {
      const c = membership.get(m)!;
      counts.set(c, (counts.get(c) ?? 0) + 1);
    });
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    if (sorted.length >= 2 && sorted[0][1] / g.degree(n) < 0.6 && sorted[1][1] >= 2) {
      contested.push({
        place_id: n,
        name: graph.getNodeAttribute(n, "name"),
        communities: sorted.slice(0, 3).map(([c]) => c),
      });
    }
  });
  contested.sort((a, b) => g.degree(b.place_id) - g.degree(a.place_id));

  return {
    count: list.length,
    modularity: round(res.modularity, 3) ?? 0,
    communities: list,
    membership,
    contested: contested.slice(0, 10),
  };
}

/** Neighbours within `hops` along PAS edges, both directions, nearest first. */
export function neighbourhood(
  graph: PasGraph,
  start: string,
  hops: number,
): { place_id: string; hops: number; lists_it: boolean; listed_by_it: boolean }[] {
  if (!graph.hasNode(start)) return [];
  const seen = new Map<string, number>([[start, 0]]);
  let frontier = [start];
  for (let h = 1; h <= hops; h++) {
    const next: string[] = [];
    for (const n of frontier) {
      graph.forEachNeighbor(n, (m) => {
        if (!seen.has(m)) {
          seen.set(m, h);
          next.push(m);
        }
      });
    }
    frontier = next;
  }
  return [...seen.entries()]
    .filter(([n]) => n !== start)
    .map(([n, h]) => ({
      place_id: n,
      hops: h,
      lists_it: graph.hasDirectedEdge(n, start),
      listed_by_it: graph.hasDirectedEdge(start, n),
    }))
    .sort((a, b) => a.hops - b.hops || graph.inDegree(b.place_id) - graph.inDegree(a.place_id));
}
