// Weekly coverage check: one small search ("restaurant", 5 places) in a few
// countries, rotating through scripts/countries.json by ISO week, so every
// covered country is checked every ~9 months at 5 a week.
// usage: APIFY_TOKEN=... node scripts/country-check.mjs [--per-week=5] [--countries=JP,BR]
// Writes a markdown table to $GITHUB_STEP_SUMMARY when set; exits 1 when 2 or more fail.
import { appendFileSync, readFileSync } from "node:fs";

const ACTOR = "nextgensda~google-maps-full-suite";
const API = "https://api.apify.com/v2";
const token = process.env.APIFY_TOKEN;
if (!token) {
  console.error("APIFY_TOKEN is not set");
  process.exit(2);
}
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const all = JSON.parse(readFileSync(new URL("./countries.json", import.meta.url), "utf8"));

function isoWeek(d = new Date()) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const jan1 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return t.getUTCFullYear() * 53 + Math.ceil(((t - jan1) / 86400000 + 1) / 7);
}

let picked;
if (arg("countries")) {
  const want = new Set(arg("countries").split(","));
  picked = all.filter((c) => want.has(c.cc));
} else {
  const n = Number(arg("per-week") ?? 5);
  const start = (isoWeek() * n) % all.length;
  picked = Array.from({ length: n }, (_, i) => all[(start + i) % all.length]);
}

async function api(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  return Array.isArray(json) ? json : (json.data ?? null); // dataset items come as a bare array
}

async function check(c) {
  const t0 = Date.now();
  const input = { mode: "search", searchQuery: "restaurant", location: c.location, maxResults: 5, language: "en" };
  let run = await api("POST", `/acts/${ACTOR}/runs?memory=512&maxTotalChargeUsd=0.05`, input);
  while (["READY", "RUNNING"].includes(run.status) && Date.now() - t0 < 10 * 60_000) {
    run = await api("GET", `/actor-runs/${run.id}?waitForFinish=60`);
  }
  const items = run.status === "SUCCEEDED" ? await api("GET", `/datasets/${run.defaultDatasetId}/items?clean=1&fields=name,address`) : [];
  const places = Array.isArray(items) ? items.length : 0;
  return {
    ...c,
    ok: run.status === "SUCCEEDED" && places > 0,
    status: run.status,
    places,
    example: Array.isArray(items) && items[0] ? `${items[0].name}, ${items[0].address ?? ""}` : (run.statusMessage ?? "").slice(0, 120),
    secs: Math.round((Date.now() - t0) / 1000),
  };
}

const results = await Promise.all(picked.map((c) => check(c).catch((e) => ({ ...c, ok: false, status: "ERROR", places: 0, example: String(e.message).slice(0, 120), secs: 0 }))));
const lines = [
  `### Country check (${new Date().toISOString().slice(0, 10)})`,
  "",
  "| | Country | Location | Places | Example / message | Seconds |",
  "|---|---|---|---|---|---|",
  ...results.map((r) => `| ${r.ok ? "✅" : "❌"} | ${r.cc} | ${r.location} | ${r.places} | ${String(r.example).replace(/\|/g, "/")} | ${r.secs} |`),
  "",
];
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n"));
process.exit(results.filter((r) => !r.ok).length >= 2 ? 1 : 0);
