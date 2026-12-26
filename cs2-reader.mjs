// CS2 Skin Tracker: home reader for an always-on Android phone (Termux) or any computer with Node 18+.
// Does what the browser tabs did, from your home connection (sites block our server):
//   • Steam inventory every 30 min (public view: lock dates come from the panel's estimate or the PC tab)
//   • DashSkins every 60 min: instant-sell prices + cheapest real listing of the candidate skins
// Config: config.json next to this file → {"key": "<import key>", "steamid": "<SteamID64>"}
// Run: node cs2-reader.mjs   (status in status.json, log on screen)
// One DashSkins round and exit (home server, hourly timer): node cs2-reader.mjs --dashskins   ("steamid" not needed)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = process.env.CS2_DIR ?? dirname(fileURLToPath(import.meta.url));
const ONLY_DASH = process.argv.includes("--dashskins");
const cfg = JSON.parse(readFileSync(join(DIR, "config.json"), "utf8"));
const KEY = String(cfg.key ?? ""), SID = String(cfg.steamid ?? "");
const ENDPOINT = cfg.endpoint ?? "https://eokzepecriqdiqyxgzfj.supabase.co/functions/v1/steam-ingest";
if (!/^[0-9a-f-]{36}$/.test(KEY) || (!ONLY_DASH && !/^\d{17}$/.test(SID))) { console.error("config.json: key ou steamid inválido"); process.exit(1); }
const UA = { "User-Agent": "cs2-skin-tracker-home-reader/1.0 (uso pessoal)" };
const status = { started: new Date().toISOString() };
const save = () => { try { writeFileSync(join(DIR, "status.json"), JSON.stringify(status, null, 2)); } catch {} };
const log = (k, v) => { status[k] = { ...v, at: new Date().toISOString() }; save(); console.log(new Date().toLocaleString("pt-BR"), k, JSON.stringify(v)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");

// ---------- Steam inventory ----------
const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const LONG = /([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) \((\d{1,2}):(\d{2}):(\d{2})\) GMT/;
function lockOf(d) {
  for (const l of [...(d.owner_descriptions || []), ...(d.descriptions || [])]) {
    const m = LONG.exec(l.value || "");
    if (m && MONTHS[m[1]] !== undefined) return new Date(Date.UTC(+m[3], MONTHS[m[1]], +m[2], +m[4], +m[5], +m[6])).toISOString();
  }
  return null;
}
export function inventoryRows(inv) {
  const descs = new Map((inv.descriptions || []).map((d) => [`${d.classid}_${d.instanceid}`, d]));
  const rows = [];
  for (const a of inv.assets || []) {
    const d = descs.get(`${a.classid}_${a.instanceid}`);
    if (!d || !a.assetid) continue;
    const t = lockOf(d);
    // never tradable (service medals, coins, applied graffiti): skip; a locked skin keeps its marketable type
    if (!d.marketable && !t && /Collectible|Graffiti|Medal|Coin|Badge|Pass/i.test(`${d.type} ${d.market_hash_name}`)) continue;
    if (!d.marketable && !t && d.tradable !== 0) continue;
    rows.push([a.assetid, d.market_hash_name, t, t || d.tradable === 0 ? 1 : 0]);
  }
  return rows;
}
async function inventory() {
  try {
    const rows = [];
    let start = "";
    for (let p = 0; p < 5; p++) {
      const r = await fetch(`https://steamcommunity.com/inventory/${SID}/730/2?l=english&count=2000${start ? `&start_assetid=${start}` : ""}`, { headers: UA });
      if (!r.ok) return log("inventario", { ok: false, erro: `Steam HTTP ${r.status}` });
      const inv = await r.json();
      rows.push(...inventoryRows(inv));
      if (!inv.more_items || !inv.last_assetid) break;
      start = inv.last_assetid;
      await sleep(2000);
    }
    if (!rows.length) return log("inventario", { ok: false, erro: "veio vazio, ignorado" });
    const up = Math.random().toString(36).slice(2, 12).padEnd(10, "0"), parts = [];
    for (let i = 0; i < rows.length; i += 60) parts.push(rows.slice(i, i + 60));
    for (let i = 0; i < parts.length; i++) {
      const r = await fetch(`${ENDPOINT}?inv=1&k=${KEY}&s=${SID}&u=${up}&p=${i + 1}&n=${parts.length}&d=${b64(parts[i])}`);
      if (!r.ok) return log("inventario", { ok: false, erro: `envio HTTP ${r.status}` });
    }
    log("inventario", { ok: true, skins: rows.length });
  } catch (e) { log("inventario", { ok: false, erro: String(e) }); }
}

// ---------- DashSkins ----------
export async function dashskins() {
  try {
    const r = await fetch("https://dashskins.com.br/api/listing/prices", { headers: UA });
    if (!r.ok) return log("dashskins", { ok: false, erro: `DashSkins HTTP ${r.status}` });
    const g = (await r.json())["730"] || {};
    const rows = Object.entries(g).filter(([, v]) => v && v.instant > 0).map(([n, v]) => [n, 0, v.instant]);
    if (rows.length < 500) return log("dashskins", { ok: false, erro: `lista curta (${rows.length})` });
    const ts = new Date().toISOString(), PART = 10000, parts = Math.ceil(rows.length / PART);
    for (let p = 1; p <= parts; p++) {
      const res = await fetch(`${ENDPOINT}?dash=1&k=${KEY}`, { method: "POST", headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ ts, part: p, parts, total: rows.length, rows: rows.slice((p - 1) * PART, p * PART) }) });
      if (!res.ok) return log("dashskins", { ok: false, erro: `envio HTTP ${res.status}` });
    }
    const q = await fetch(`${ENDPOINT}?dashq=1&k=${KEY}`);
    const names = q.ok ? (await q.json()).names || [] : [];
    const found = [];
    for (const name of names) {
      const p = new URLSearchParams({ search: name, sort_by: "price", sort_dir: "asc", limit: "20" });
      const s = await fetch(`https://dashskins.com.br/api/listing?${p}`, { headers: UA });
      if (s.ok) {
        const same = ((await s.json()).results || []).filter((x) => x.market_hash_name === name && x.price > 0);
        found.push([name, same.length ? Math.min(...same.map((x) => x.price)) : 0, same.length]);
      }
      await sleep(1500);
    }
    const res = await fetch(`${ENDPOINT}?dash=1&listings=1&k=${KEY}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ ts, rows: found }) });
    log("dashskins", { ok: res.ok, precos_na_hora: rows.length, anuncios: `${found.filter((x) => x[2]).length}/${names.length}` });
  } catch (e) { log("dashskins", { ok: false, erro: String(e) }); }
}

// ---------- loop (a long sleep cannot drift: each task re-arms after it ends) ----------
async function every(min, fn) { for (;;) { await fn(); await sleep(min * 60e3); } }
if (ONLY_DASH) {
  await dashskins();
  process.exit(status.dashskins?.ok ? 0 : 1);   // a failed round shows up as a failed service
} else if (!process.env.CS2_NO_LOOP) {
  console.log("CS2 leitor de casa ligado. Ctrl+C para parar.");
  every(30, inventory);
  sleep(20e3).then(() => every(60, dashskins));
}
