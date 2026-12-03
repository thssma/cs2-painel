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
      if (x.c !== "at" && a.n >= 20 && a.hit_rate < 45) return { ...out, c: "at", t: side === "buy" ? (x.c === "ok" ? "Espere: esse sinal de compra errou muito nas últimas semanas" : "Sem sinal claro: evitar não tem acertado agora")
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
  g.CS2Plan = { planBudget, spike, timing, buildInventory };
})(globalThis);
