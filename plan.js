// "Quanto investir": splits the free budget across today's suggestions.
// Pure (no DOM, no network) so it can be unit-tested. Exposed as globalThis.CS2Plan.
(function (g) {
  const cents = (v) => Math.round(v * 100) / 100;
  /**
   * @param {Array<{buy_cost:number, net_profit:number, max_qty?:number, max_share?:number}>} opps best first
   * @param {number} available money free to invest (budget minus what is already in skins)
   * @param {{maxShare?:number}} opts maxShare = most of the budget in one skin (default 40%)
   */
  function planBudget(opps, available, opts = {}) {
    const share = opts.maxShare ?? 0.4;
    const free = Number.isFinite(available) && available > 0 ? available : 0;
    const lines = [];
    let left = free;
    for (const o of opps ?? []) {
      const unit = Number(o?.buy_cost), gain = Number(o?.net_profit);
      if (!(unit > 0) || !(gain > 0)) continue;
      // one unit is always allowed if it fits, even above the share cap (small budgets)
      const byShare = Math.max(1, Math.floor((free * (o.max_share ?? share) + 1e-9) / unit));
      const qty = Math.min(Math.max(1, Math.floor(o.max_qty ?? 1)), byShare, Math.floor((left + 1e-9) / unit));
      if (qty < 1) continue;
      lines.push({ o, qty, cost: cents(qty * unit), profit: cents(qty * gain) });
      left -= qty * unit;
      if (left < 0.01) break;
    }
    const spent = cents(lines.reduce((t, l) => t + l.cost, 0));
    return { lines, spent, profit: cents(lines.reduce((t, l) => t + l.profit, 0)), left: cents(free - spent) };
  }
  /**
   * Steam price jump in the last week vs the 90-day median: a spike tends to come back down
   * before the 7-day trade lock ends. ratio = d7 / d90.
   * @returns {{ratio:number, kind:"up"|"down"|null}|null} null when there is not enough history
   */
  function spike(h, up = 1.5, down = 0.67) {
    const d7 = Number(h?.d7_median), d90 = Number(h?.d90_median);
    if (!(d7 > 0) || !(d90 > 0)) return null;
    const ratio = d7 / d90;
    return { ratio, kind: ratio >= up ? "up" : ratio <= down ? "down" : null };
  }
  /**
   * "Vale comprar? / Vale vender?" for one skin: where the price sits in its 1-year range (Steam history),
   * the recent trend (Skinport 7d change) and how fast it sells.
   * @param {{y1_low?:number, y1_high?:number, d7_median?:number, d90_median?:number}} h Steam history row
   * @param {{chg7?:number|null, perDay?:number|null}} m market data: 7d change (0.05 = +5%), sales per day
   * @param {Array<{side:"buy"|"sell", code:string, n:number, hit_rate:number}>} [acc] past hit rate of each signal
   *   key (v_timing_accuracy, code = k): a go/avoid/hold signal that was right < 45% of 20+ times is downgraded to neutral
   * @returns {{pos:number|null, buy:{c:"ok"|"at"|"no", t:string}, sell:{c:"ok"|"at"|"no", t:string}, why:string[]}}
   *   c: ok = go, at = wait/neutral, no = avoid · pos: 0 = 1-year low, 1 = 1-year high
   */
  function timing(h, m = {}, acc = []) {
    const low = Number(h?.y1_low), high = Number(h?.y1_high), d7 = Number(h?.d7_median);
    const pos = low > 0 && high > low && d7 > 0 ? Math.min(1, Math.max(0, (d7 - low) / (high - low))) : null;
    const chg = Number.isFinite(m.chg7) ? m.chg7 : null, perDay = Number.isFinite(m.perDay) ? m.perDay : null;
    const sp = spike(h), why = [];
    if (pos != null) why.push(pos <= 0.25 ? "perto da mínima do ano" : pos >= 0.75 ? "perto da máxima do ano" : "no meio da faixa do ano");
    if (chg != null && chg <= -0.05) why.push("caindo na semana");
    else if (chg != null && chg >= 0.05) why.push("subindo na semana");
    if (sp?.kind === "up") why.push("pico recente (tende a voltar)");
    if (perDay != null && perDay < 1) why.push("vende pouco");
    // every call has a key (k) so the system can learn the hit rate of each kind of signal separately
    let buy;
    if (sp?.kind === "up") buy = { k: "spike", c: "no", t: "Evite: subiu rápido demais" };
    else if (perDay != null && perDay < 1) buy = { k: "thin", c: "no", t: "Evite: vende pouco" };
    else if (pos != null && pos <= 0.25 && chg != null && chg <= -0.05) buy = { k: "dip", c: "ok", t: "Bom momento: caiu forte perto da mínima do ano" };
    else if (chg != null && chg <= -0.05) buy = { k: "fall", c: "at", t: "Espere: ainda está caindo" };
    else if (pos != null && pos >= 0.75) buy = { k: "high", c: "at", t: "Espere: está caro para o ano" };
    else if (pos != null && pos <= 0.25) buy = { k: "low", c: "ok", t: "Bom momento para comprar" };
    else buy = { k: "mid", c: "at", t: "Preço normal: só compre com lucro garantido" };
    let sell;
    if (sp?.kind === "up" || (pos != null && pos >= 0.75)) sell = { k: "peak", c: "ok", t: "Bom momento para vender" };
    else if (chg != null && chg <= -0.05 && (pos == null || pos > 0.25)) sell = { k: "falling", c: "ok", t: "Venda logo: está caindo" };
    else if (pos != null && pos <= 0.25) sell = { k: "cheap", c: "no", t: "Segure: está barata para o ano" };
    else sell = { k: "mid", c: "at", t: "Preço normal: venda se já tiver lucro" };
    const learned = (side, x) => {
      const a = (acc ?? []).find((r) => r.side === side && r.code === x.k);
      if (!a || !(a.n > 0)) return x;
      const out = { ...x, hit: a.hit_rate, n: a.n };
      if (x.c !== "at" && a.n >= 20 && a.hit_rate < 50) return { ...out, c: "at", t: side === "buy" ? (x.c === "ok" ? "Espere: esse sinal de compra errou muito nas últimas semanas" : "Sem sinal claro: evitar não tem acertado agora")
        : x.c === "ok" ? "Sem pressa: esse sinal de venda errou muito nas últimas semanas" : "Sem sinal claro: segurar barata não tem dado certo agora (o mercado segue caindo)" };
      return out;
    };
    return { pos, buy: learned("buy", buy), sell: learned("sell", sell), why };
  }
  /**
   * "Montar inventário": pick a mix of skins to keep that fits the budget. Highest score first, one skin per
   * weapon on the first pass (variety), then a second pass that allows repeats of weapon type to use the money left.
   * A single skin can take the whole budget only when nothing else fits.
   * @param {{item_id:number, weapon?:string|null, best_price:number, score:number}[]} picks sorted or not
   * @param {number} budget
   * @param {{maxShare?:number, count?:number}} [opts] max share of the budget per skin when there are alternatives
   *   (default 0.6, or 1.8/count when a number of skins is wanted) · count: stop after that many skins
   * @returns {{lines:any[], spent:number, left:number}}
   */
  function buildInventory(picks, budget, opts = {}) {
    const count = opts.count > 0 ? Math.floor(opts.count) : Infinity;
    const maxShare = opts.maxShare ?? (Number.isFinite(count) ? Math.min(0.6, 1.8 / count) : 0.6);
    const list = (picks ?? []).filter((p) => p && p.best_price > 0 && p.best_price <= budget).slice().sort((a, b) => b.score - a.score);
    const lines = [], used = new Set(), weapons = new Set(), skins = new Set();
    // same skin in another wear / StatTrak counts as the same skin (never twice in one inventory)
    const base = (p) => String(p.market_hash_name ?? p.item_id).replace(/^(StatTrak™ |Souvenir )/, "").replace(/ \([^)]*\)$/, "");
    let left = budget;
    const cap = list.length > 1 ? budget * maxShare : budget;
    for (const pass of [0, 1]) {
      for (const p of list) {
        if (lines.length >= count) break;
        if (used.has(p.item_id) || skins.has(base(p)) || p.best_price > left || p.best_price > cap) continue;
        if (pass === 0 && p.weapon && weapons.has(p.weapon)) continue;
        lines.push(p); used.add(p.item_id); skins.add(base(p)); if (p.weapon) weapons.add(p.weapon);
        left = Math.round((left - p.best_price) * 100) / 100;
      }
    }
    if (!lines.length && list.length) { const p = list[0]; lines.push(p); left = Math.round((budget - p.best_price) * 100) / 100; }
    return { lines, spent: Math.round((budget - left) * 100) / 100, left };
  }

  // "Criar inventário": market names → one entry per skin with the price of each wear
  const WEAR_CODE = { "Factory New": "FN", "Minimal Wear": "MW", "Field-Tested": "FT", "Well-Worn": "WW", "Battle-Scarred": "BS" };
  const WEAR_ORDER = ["FN", "MW", "FT", "WW", "BS"];
  /** "★ StatTrak™ Karambit | Doppler (Factory New)" → {star, variant:"st", base:"Karambit | Doppler", wear:"FN"} */
  function parseSkin(name) {
    const m = /^(★ )?(StatTrak™ |Souvenir )?(.+?)(?: \((Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\))?$/.exec(String(name ?? "").trim());
    if (!m) return null;
    const variant = m[2] === "StatTrak™ " ? "st" : m[2] === "Souvenir " ? "souv" : "normal";
    const base = m[3], i = base.indexOf(" | ");
    return { star: !!m[1], variant, base, weapon: i >= 0 ? base.slice(0, i) : base, finish: i >= 0 ? base.slice(i + 3) : "Sem pintura", wear: m[4] ? WEAR_CODE[m[4]] : null };
  }
  /**
   * @param {Array<{item_id:number, market_hash_name:string, best_price:number, best_market:string, image?:string}>} rows
   * @param {{variant?:"normal"|"st"|"souv", max?:number}} opts
   * @returns {Array<{base:string, finish:string, min:number, wears:Object<string,{price,market,item_id,name,image}>}>} cheapest first
   */
  function groupSkins(rows, opts = {}) {
    const want = opts.variant ?? "normal", max = Number.isFinite(opts.max) ? opts.max : Infinity, by = new Map();
    for (const r of rows ?? []) {
      const p = parseSkin(r?.market_hash_name), price = Number(r?.best_price);
      if (!p || p.variant !== want || !(price > 0)) continue;
      const k = p.base, g = by.get(k) ?? { base: k, finish: p.finish, star: p.star, image: r.image ?? null, wears: {} };
      const w = p.wear ?? "—", cur = g.wears[w];
      if (!cur || price < cur.price) g.wears[w] = { price: cents(price), market: r.best_market, item_id: r.item_id, name: r.market_hash_name, image: r.image ?? null };
      if (!g.image && r.image) g.image = r.image;
      by.set(k, g);
    }
    return [...by.values()].map((g) => ({ ...g, min: Math.min(...Object.values(g.wears).map((w) => w.price)) }))
      .filter((g) => g.min <= max).sort((a, b) => a.min - b.min || a.base.localeCompare(b.base));
  }
  /** letter in colors.json (tools/skin_colors.py) → name and swatch */
  const COLORS = [["r", "Vermelho", "#d8342c"], ["l", "Laranja", "#f0801f"], ["y", "Amarelo", "#f2c62e"], ["g", "Verde", "#3f9b46"], ["b", "Azul", "#2f78d6"], ["u", "Roxo", "#7b3fc4"],
    ["p", "Rosa", "#e85aa8"], ["n", "Marrom", "#8a5a33"], ["w", "Branco", "#f4f4f2"], ["c", "Cinza", "#8d939b"], ["k", "Preto", "#15171a"]];
  /** color used to light a skin's picture: its first vivid color, else its main one (black would not show on dark) */
  function tint(letters) {
    const k = [...(letters ?? "")], c = k.find((x) => !"nwck".includes(x)) ?? k[0];
    return c && c !== "k" ? COLORS.find((x) => x[0] === c)?.[2] ?? "#8d939b" : "#8d939b";
  }
  /** rarity.json number → name and the color the game uses */
  const RARITIES = [["Nível consumidor", "#b0c3d9"], ["Nível industrial", "#5e98d9"], ["Nível militar", "#4b69ff"], ["Restrito", "#8847ff"], ["Secreto", "#d32ce6"], ["Oculto", "#eb4b4b"], ["Contrabando", "#e4ae39"], ["Extraordinário", "#eb4b4b"]];
  /** "50", "50,5", "1.200,50" → number; empty or invalid → null */
  function parseMoney(v) {
    let t = String(v ?? "").replace(/[R$\s]/g, ""); if (!t) return null;
    if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
    const n = Number(t); return Number.isFinite(n) && n >= 0 ? n : null;
  }
  /**
   * Price range and color on top of groupSkins. Wears outside the range leave the skin; a skin with none left goes away.
   * @param {{min?:number|null, max?:number|null, cap?:number, colors?:string[], colorMap?:Object<string,string>}} f  colors: any of them matches
   */
  function filterSkins(skins, f = {}) {
    let lo = f.min ?? 0, hi = f.max ?? Infinity; if (lo > hi) [lo, hi] = [hi, lo];
    hi = Math.min(hi, f.cap ?? Infinity);   // the budget still rules inside a range
    const want = f.colors ?? [], ranged = f.min != null || f.max != null, out = [];
    for (const s of skins ?? []) {
      if (want.length && !want.some((c) => (f.colorMap?.[(s.star ? "★ " : "") + s.base] ?? "").includes(c))) continue;
      if (!ranged) { out.push(s); continue; }
      const wears = Object.fromEntries(Object.entries(s.wears).filter(([, w]) => w.price >= lo && w.price <= hi)), prices = Object.values(wears).map((w) => w.price);
      if (prices.length) out.push({ ...s, wears, min: Math.min(...prices) });
    }
    return ranged ? out.sort((a, b) => a.min - b.min || a.base.localeCompare(b.base)) : out;
  }
  /** how many skins each variant has under the max (and the filters) → {normal, st, souv} */
  const countVariants = (rows, max, f) => Object.fromEntries(["normal", "st", "souv"].map((variant) => [variant, filterSkins(groupSkins(rows, { variant, max }), f).length]));
  /** one entry per skin and variant: choosing another skin adds it, choosing another wear of the same skin replaces it */
  const pickKey = (p) => `${p.variant ?? "normal"}|${p.raw}`;
  /** saved picks → current format (until 2027-01 they were keyed by weapon, one skin each); broken entries are dropped */
  function fixPicks(picks) {
    const out = {};
    for (const [k, p] of Object.entries(picks && typeof picks === "object" ? picks : {})) {
      if (!p?.raw || !(Number(p.price) > 0)) continue;
      const q = { ...p, slot: p.slot ?? k }; out[pickKey(q)] = q;
    }
    return out;
  }
  /** picks: {key: {price}} → totals against the budget */
  function invTotals(picks, budget) {
    const used = cents(Object.values(picks ?? {}).reduce((t, p) => t + (Number(p?.price) || 0), 0));
    const b = Number(budget) > 0 ? Number(budget) : 0;
    return { used, left: cents(b - used), pct: b ? Math.min(100, Math.round((used / b) * 1000) / 10) : 0, over: used > b + 1e-9 };
  }
  /** What to tap to install the panel when the browser does not offer it by itself. */
  function installSteps(ua, touches = 0) {
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touches > 1), android = /Android/.test(ua);  // iPad reports itself as a Mac
    const login = "Se o app pedir, entre de novo com o mesmo nome e link da Steam.";
    if (/FBAN|FBAV|Instagram|WhatsApp|Telegram|; wv\)/.test(ua) || (ios && !/Safari\//.test(ua))) {
      return [`O painel abriu dentro de outro aplicativo, e ali não dá para instalar. No menu dele, escolha “Abrir no ${ios ? "Safari" : "Chrome"}”.`, "Toque em “Instalar app” de novo."];
    }
    if (ios) return ["Toque em Compartilhar (o quadrado com a seta para cima).", "Role a lista e toque em “Adicionar à Tela de Início”.", `Toque em “Adicionar”. ${login}`];
    if (android) return ["Toque no menu ⋮ do navegador.", "Toque em “Instalar app” ou “Adicionar à tela inicial”.", "Confirme em “Instalar”. Se essa opção não aparecer, abra o painel no Chrome."];
    return ["No Chrome ou no Edge, clique no ícone de instalar, no fim da barra de endereço.", "Confirme em “Instalar”."];
  }

  g.CS2Plan = { installSteps, planBudget, spike, timing, buildInventory, monthlyTax, lastBusinessDay, parseSkin, groupSkins, filterSkins, parseMoney, COLORS, RARITIES, tint, countVariants, pickKey, fixPicks, invTotals, WEAR_ORDER };

  // ---------- Lucro real por mês + imposto (ganho de capital, pessoa física) ----------
  // Regra usada: vendas do mês até o limite (R$ 35 mil, Lei 9.250 art. 22) → isento; acima → 15% sobre o lucro positivo
  // do mês, DARF 4600 até o último dia útil do mês seguinte (feriados não considerados). Simplificação informativa.
  const monthKey = (iso) => {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(new Date(iso));
    return `${p.find((x) => x.type === "year").value}-${p.find((x) => x.type === "month").value}`;
  };
  function lastBusinessDay(year, month1) { // last Mon–Fri of the given month (1–12)
    const d = new Date(Date.UTC(year, month1, 0));
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  /**
   * @param {Array<{sold_at?:string|null, sell_price?:number|null, qty?:number, realized_profit?:number|null}>} trades
   * @param {{limit?:number, rate?:number}} opts
   * @returns {Array<{month:string, n:number, sales:number, profit:number, exempt:boolean, tax:number, due:string|null}>} newest first
   */
  function monthlyTax(trades, opts = {}) {
    const limit = opts.limit ?? 35000, rate = opts.rate ?? 0.15, by = new Map();
    for (const t of trades ?? []) {
      if (!t?.sold_at || t.sell_price == null) continue;
      const k = monthKey(t.sold_at), m = by.get(k) ?? { month: k, n: 0, sales: 0, profit: 0 };
      m.n++; m.sales += Number(t.sell_price) * Math.max(1, Number(t.qty) || 1); m.profit += Number(t.realized_profit) || 0;
      by.set(k, m);
    }
    return [...by.values()].sort((a, b) => b.month.localeCompare(a.month)).map((m) => {
      const exempt = m.sales <= limit, tax = exempt ? 0 : cents(Math.max(0, m.profit) * rate);
      const [y, mo] = m.month.split("-").map(Number);
      return { ...m, sales: cents(m.sales), profit: cents(m.profit), exempt, tax, due: tax > 0 ? lastBusinessDay(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1) : null };
    });
  }
})(globalThis);
