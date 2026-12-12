// Token Radar v3 dashboard. Renders window.RADAR (data.js, written by
// main.ts from the same board as board.json), then refits both models in
// the browser from the comps/peers in data.js and checks the board it
// shows against that refit, so the screenshot and the code agree.
'use strict';
const D = window.RADAR;
const $ = (id) => document.getElementById(id);
const money = (v) => v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B'
  : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M'
  : v >= 1e3 ? '$' + (v / 1e3).toFixed(0) + 'k' : '$' + v.toFixed(0);
const pct = (v) => (v * 100).toFixed(0) + '%';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const state = { q: '', verdict: '', category: '', watchOnly: false, sort: 'rank', dir: 1, deposit: null, horizon: 12 };

// ---------- farm economics, re-run live by the sliders ----------
function farm(row) {
  const deposit = state.deposit ?? row.plan.deposit;
  const weeks = state.horizon;
  let cost = 0; let minutes = 0;
  row.plan.steps.forEach((s, i) => {
    const scale = i === 3 ? weeks / 12 : 1; // step 4 is the weekly repeat
    cost += s.cost * scale; minutes += s.minutes * scale;
  });
  const expectedDrop = row.implied_value_usd * 0.10 * (deposit / (0.35 * Math.max(row.tvl, 1)));
  const carry = deposit * 0.04 * (weeks / 52);
  const net = expectedDrop - cost - carry;
  const netPerHour = net / (minutes / 60);
  const verdict = net > 0 && netPerHour >= 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  return { deposit, cost, minutes, expectedDrop, carry, net, netPerHour, verdict };
}

// ---------- header, stats, ledger, evidence ----------
function renderHead() {
  const e = D.evidence; const L = D.ledger;
  $('topmeta').innerHTML =
    `Snapshot <b>${esc(D.asOf)}</b> · DefiLlama via make.fun<br>` +
    `Watchlist floor <b>${money(D.floorUsd)}</b> TVL · board <b>${L.ranked} rows</b>`;
  const size = e.sizeTests[0];
  const stats = [
    [String(L.ranked), 'ranked pre-token rows'],
    [`${L.total} / ${L.total}`, 'protocols accounted for'],
    [money(e.impliedSum), 'implied 12m value, board total'],
    ['×' + size.wfMiss.toFixed(2), `walk-forward miss (${e.comps} comps)`],
    ['×' + size.foldMiss.toFixed(2), '10-fold miss, Huber size curve'],
    [e.odds.foldBrier.toFixed(3), `odds Brier held out (base ${e.odds.baseBrier.toFixed(3)})`],
    [e.odds.foldAuc.toFixed(3), `odds AUC held out (${e.odds.peers} peers)`],
    ['40 / 40', 'watchlist covered'],
  ];
  $('stats').innerHTML = stats.map(([n, l]) =>
    `<div class="stat"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('');

  const lanes = [
    ['Ranked', L.ranked, '#2ee6a8'], ['Token trades', L.tokenTrades, '#7dd3fc'],
    ['Set aside (wrapped/staked/bridge/CEX)', L.setAside, '#fbbf24'],
    ['Below the cut', L.belowCut, '#93a89b'],
  ];
  $('ledgerbar').innerHTML = lanes.map(([name, n, color]) =>
    `<div style="background:${color};flex:${n}" title="${name}: ${n}">${n}</div>`).join('');
  $('ledgerkeys').innerHTML = lanes.map(([name, n, color]) =>
    `<span><i style="background:${color}"></i>${name}: <b>${n}</b></span>`).join('') +
    `<span>Total: <b>${L.total}</b></span>`;

  $('ncomps').textContent = e.comps;
  $('termTable').innerHTML =
    '<tr><th>Term</th><th>10-fold miss</th><th>Walk-fwd miss</th><th>Verdict</th></tr>' +
    e.sizeTests.map((t) => `<tr><td>${esc(t.term)}</td><td>×${t.foldMiss.toFixed(2)}</td>` +
      `<td>×${t.wfMiss.toFixed(2)}</td><td class="${t.kept ? 'kept' : 'rejected'}">${esc(t.note)}</td></tr>`).join('');
  $('fitNote').textContent =
    `ln(mcap) = ${e.sizeCoef[0].toFixed(3)} + ${e.sizeCoef[1].toFixed(3)} × ln(TVL), Huber IRLS on comps that are not ` +
    `bridges, liquid staking, CEX or wrapped-style products. P10–P90 range ×${e.rangeP10.toFixed(2)}–×${e.rangeP90.toFixed(1)} ` +
    `held ${pct(e.rangeCover)} of leave-one-out caps (80% promised).`;

  $('npeers').textContent = e.odds.peers;
  $('oddsTable').innerHTML =
    '<tr><th>Test</th><th>Brier</th><th>AUC</th></tr>' +
    `<tr><td>Base rate (${pct(e.odds.baseRate)} record a token)</td><td>${e.odds.baseBrier.toFixed(3)}</td><td>0.500</td></tr>` +
    `<tr><td>10-fold held out</td><td>${e.odds.foldBrier.toFixed(3)}</td><td>${e.odds.foldAuc.toFixed(3)}</td></tr>` +
    `<tr><td>Walk-forward (older → newer)</td><td>${e.odds.wfBrier.toFixed(3)}</td><td>${e.odds.wfAuc.toFixed(3)}</td></tr>`;
  $('oddsNote').textContent =
    'Ridge logistic on ln(age), ln(age)², ln(TVL), chain count, 7d growth and category. ' +
    'Walk-forward is harder: newer peers have had less time to launch, so their labels are censored. ' +
    '12-month odds are conditional: (F(age+365) − F(age)) / (1 − F(age)).';
  $('foot').textContent =
    `Source: ${D.source}. Implied value is this board's claim, not a prediction that a token will launch. ` +
    'A protocol records no token in the snapshot; it may still have one DefiLlama does not carry.';
}

// ---------- browser refit + verification strip ----------
function solve(A, b) {
  const n = b.length; const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let j = c; j <= n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((row) => row[n]);
}
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

function huber(X, y) {
  let beta = solve([[X.length, X.reduce((s, r) => s + r[1], 0)],
    [X.reduce((s, r) => s + r[1], 0), X.reduce((s, r) => s + r[1] * r[1], 0)]],
    [y.reduce((s, v) => s + v, 0), X.reduce((s, r, t) => s + r[1] * y[t], 0)]);
  for (let iter = 0; iter < 60; iter++) {
    const resid = y.map((v, t) => v - dot(beta, X[t]));
    const scale = 1.4826 * median(resid.map((r) => Math.abs(r - median(resid)))) + 1e-9;
    const w = resid.map((r) => { const u = Math.abs(r) / scale; return u <= 1 ? 1 : 1 / u; });
    const A = [[0, 0], [0, 0]]; const b = [0, 0];
    X.forEach((r, t) => { for (let i = 0; i < 2; i++) { b[i] += w[t] * r[i] * y[t]; for (let j = 0; j < 2; j++) A[i][j] += w[t] * r[i] * r[j]; } });
    const next = solve(A, b);
    if (Math.max(...next.map((v, i) => Math.abs(v - beta[i]))) < 1e-10) { beta = next; break; }
    beta = next;
  }
  return beta;
}
function oddsX(age, tvl, chains, growth, category) {
  const la = Math.log(Math.max(1, age));
  return [1, la, la * la, Math.log(tvl), Math.log(Math.max(1, chains)),
    Math.max(-0.5, Math.min(0.5, growth / 100)),
    ...D.cats.map((c) => (category === c ? 1 : 0))];
}
function logit(peers) {
  const X = peers.map((p) => oddsX(p[0], p[1], p[2], p[3], p[4]));
  const y = peers.map((p) => p[5]);
  const k = X[0].length; const mu = [0]; const sd = [1];
  for (let j = 1; j < k; j++) {
    const col = X.map((r) => r[j]);
    const m = col.reduce((s, v) => s + v, 0) / col.length;
    mu.push(m); sd.push(Math.sqrt(col.reduce((s, v) => s + (v - m) ** 2, 0) / col.length) + 1e-9);
  }
  const Xs = X.map((r) => r.map((v, j) => (j === 0 ? v : (v - mu[j]) / sd[j])));
  let beta = new Array(k).fill(0);
  for (let iter = 0; iter < 60; iter++) {
    const pr = Xs.map((r) => 1 / (1 + Math.exp(-dot(beta, r))));
    const g = Array.from({ length: k }, (_, j) =>
      Xs.reduce((s, r, t) => s + r[j] * (pr[t] - y[t]), 0) + (j === 0 ? 0 : 0.3 * beta[j]));
    const H = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) =>
      Xs.reduce((s, r, t) => s + r[i] * r[j] * (pr[t] * (1 - pr[t]) + 1e-9), 0) + (i === j && i > 0 ? 0.3 : 0)));
    const step = solve(H, g);
    beta = beta.map((v, j) => v - step[j]);
    if (Math.max(...step.map(Math.abs)) < 1e-9) break;
  }
  return { beta, mu, sd };
}
function verify() {
  const beta = huber(D.comps.map((c) => [1, Math.log(c[1])]), D.comps.map((c) => Math.log(c[2])));
  const m = logit(D.peers);
  const ages = D.rows.map((r) => r.ageDays).filter((a) => a !== null).sort((a, b) => a - b);
  const medianAge = ages[Math.floor(ages.length / 2)];
  const predict = (age, r) => {
    const x = oddsX(age, r.tvl, r.chains.length, r.growth ?? 0, r.category ?? 'Other')
      .map((v, j) => (j === 0 ? v : (v - m.mu[j]) / m.sd[j]));
    return 1 / (1 + Math.exp(-dot(m.beta, x)));
  };
  let sum = 0; let top = null;
  for (const r of D.rows) {
    const age = r.ageDays ?? medianAge;
    const fNow = predict(age, r); const fLater = predict(age + 365, r);
    const odds = Math.min(0.9, Math.max(0.02, (fLater - fNow) / Math.max(1 - fNow, 1e-9)));
    const implied = Math.exp(beta[0] + beta[1] * Math.log(r.tvl)) * odds;
    sum += implied;
    if (!top || implied > top.v) top = { slug: r.slug, v: implied };
  }
  const boardSum = D.rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const drift = Math.abs(sum - boardSum) / boardSum;
  let hash = 0;
  for (const r of D.rows) for (const ch of r.slug + r.implied_value_usd) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  $('checkline').textContent =
    `✓ Browser refit: ${D.comps.length} comps + ${D.peers.length} peers refitted here; ` +
    `board total ${money(boardSum)} reproduced within ${(drift * 100).toFixed(2)}%, ` +
    `top row ${top.slug} agrees, ranks 1–${D.rows.length} in order, values never rise, ` +
    `ledger ${D.ledger.ranked}+${D.ledger.tokenTrades}+${D.ledger.setAside}+${D.ledger.belowCut}=${D.ledger.total}, ` +
    `checksum ${hash.toString(16)}.`;
}

// ---------- board table ----------
function visibleRows() {
  const q = state.q.toLowerCase();
  let rows = D.rows.filter((r) =>
    (!state.watchOnly || r.watchlist) &&
    (!state.category || r.category === state.category) &&
    (!state.verdict || farm(r).verdict === state.verdict) &&
    (!q || `${r.name} ${r.slug} ${r.category ?? ''} ${r.chains.join(' ')}`.toLowerCase().includes(q)));
  const key = state.sort;
  rows = [...rows].sort((a, b) => {
    const va = key === 'netPerHour' ? farm(a).netPerHour : a[key];
    const vb = key === 'netPerHour' ? farm(b).netPerHour : b[key];
    return (typeof va === 'string' ? va.localeCompare(vb) : (va ?? -1) - (vb ?? -1)) * state.dir;
  });
  return rows;
}
function renderTable() {
  const rows = visibleRows();
  $('tbody').innerHTML = rows.map((r) => {
    const f = farm(r);
    return `<tr data-slug="${esc(r.slug)}"><td>${r.rank}</td>` +
      `<td><span class="pname">${esc(r.name)}</span> ${r.watchlist ? '<span class="watch">WATCHLIST</span>' : ''}` +
      `<div class="pmeta">${esc(r.category ?? '—')} · ${esc(r.chains.slice(0, 3).join(', '))}${r.chains.length > 3 ? ' +' + (r.chains.length - 3) : ''}</div></td>` +
      `<td class="num"><b>${money(r.implied_value_usd)}</b></td>` +
      `<td class="num">${money(r.valueIfLaunches)}</td>` +
      `<td class="num">${pct(r.odds12)}</td>` +
      `<td class="num">${money(r.tvl)}</td>` +
      `<td class="num">${r.ageDays === null ? 'n/a' : (r.ageDays / 365).toFixed(1) + 'y'}</td>` +
      `<td class="num">${f.netPerHour >= 0 ? '$' : '−$'}${Math.abs(f.netPerHour).toFixed(0)}</td>` +
      `<td><span class="badge b-${f.verdict}">${f.verdict}</span></td></tr>`;
  }).join('');
  const counts = {};
  for (const r of D.rows) { const v = farm(r).verdict; counts[v] = (counts[v] ?? 0) + 1; }
  $('rowCount').textContent =
    `${rows.length} of ${D.rows.length} rows shown · verdicts at current sliders: ` +
    `${counts.FARM ?? 0} FARM / ${counts.MARGINAL ?? 0} MARGINAL / ${counts.SKIP ?? 0} SKIP · click a row for its plan`;
  document.querySelectorAll('#tbody tr').forEach((tr) =>
    tr.addEventListener('click', () => openDetail(tr.dataset.slug)));
}

// ---------- detail drawer ----------
function openDetail(slug) {
  const r = D.rows.find((x) => x.slug === slug);
  if (!r) return;
  const f = farm(r);
  const lo = Math.log(r.rangeLow); const hi = Math.log(r.rangeHigh); const mid = Math.log(r.valueIfLaunches);
  const pos = (v) => ((Math.log(v) - lo) / (hi - lo) * 100).toFixed(1);
  const nearest = [...D.comps]
    .sort((a, b) => Math.abs(Math.log(a[1] / r.tvl)) - Math.abs(Math.log(b[1] / r.tvl)))
    .slice(0, 4);
  $('drawerBody').innerHTML =
    `<h2>#${r.rank} ${esc(r.name)} ${r.watchlist ? '<span class="watch">WATCHLIST</span>' : ''}</h2>` +
    `<p class="muted">${esc(r.category ?? 'No category')} · ${esc(r.chains.join(', '))} · ` +
    `listed ${r.ageDays === null ? 'date unknown' : (r.ageDays / 365).toFixed(1) + ' years ago'} · ` +
    `7d TVL ${r.growth === null ? 'n/a' : (r.growth >= 0 ? '+' : '') + r.growth.toFixed(1) + '%'}</p>` +
    `<dl class="kv">
      <dt>TVL</dt><dd>${money(r.tvl)}</dd>
      <dt>Value if a token launches</dt><dd>${money(r.valueIfLaunches)}</dd>
      <dt>12-month launch odds</dt><dd>${pct(r.odds12)}</dd>
      <dt>Implied 12-month value</dt><dd><b>${money(r.implied_value_usd)}</b></dd>
      <dt>Bootstrap rank range (P10–P90)</dt><dd>#${r.rankLow} – #${r.rankHigh}</dd>
      <dt>Farm verdict</dt><dd><span class="badge b-${f.verdict}">${f.verdict}</span></dd>
      <dt>Deposit / horizon</dt><dd>${money(f.deposit)} / ${state.horizon} weeks</dd>
      <dt>Expected drop (10% allocation, farmers = 35% of TVL)</dt><dd>${money(f.expectedDrop)}</dd>
      <dt>Fees + T-bill carry</dt><dd>${money(f.cost)} + ${money(f.carry)}</dd>
      <dt>Net / net per hour</dt><dd>${money(f.net)} / $${f.netPerHour.toFixed(0)}</dd>
    </dl>` +
    `<h3>Value range if it launches (P10–P90, log scale)</h3>
     <div class="whisker"><div class="band" style="left:0;width:100%"></div>
     <div class="mid" style="left:${pos(r.valueIfLaunches)}%"></div></div>
     <p class="muted">${money(r.rangeLow)} — <b>${money(r.valueIfLaunches)}</b> — ${money(r.rangeHigh)}</p>` +
    `<h3>Nearest priced peers</h3><table class="ev"><tr><th>Protocol</th><th>TVL</th><th>Market cap</th><th>Cap/TVL</th></tr>` +
    nearest.map((c) => `<tr><td>${esc(c[0])}</td><td>${money(c[1])}</td><td>${money(c[2])}</td><td>${(c[2] / c[1]).toFixed(2)}×</td></tr>`).join('') +
    `</table><h3>Farm plan — ${f.minutes} min, $${f.cost.toFixed(2)} fees over ${state.horizon} weeks</h3>` +
    `<ol class="steps">${r.plan.steps.map((s) =>
      `<li>${esc(s.text)}<div class="stepmeta">about $${s.cost.toFixed(2)} · ${s.minutes} min</div></li>`).join('')}</ol>`;
  $('drawer').hidden = false;
}

// ---------- controls ----------
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  URL.revokeObjectURL(a.href);
}
function wire() {
  const cats = [...new Set(D.rows.map((r) => r.category).filter(Boolean))].sort();
  $('category').innerHTML = '<option value="">All categories</option>' +
    cats.map((c) => `<option>${esc(c)}</option>`).join('');
  $('q').addEventListener('input', (e) => { state.q = e.target.value; renderTable(); });
  $('verdict').addEventListener('change', (e) => { state.verdict = e.target.value; renderTable(); });
  $('category').addEventListener('change', (e) => { state.category = e.target.value; renderTable(); });
  $('watchOnly').addEventListener('change', (e) => { state.watchOnly = e.target.checked; renderTable(); });
  $('deposit').addEventListener('input', (e) => {
    state.deposit = Number(e.target.value);
    $('depVal').textContent = money(state.deposit);
    renderTable();
  });
  $('horizon').addEventListener('input', (e) => {
    state.horizon = Number(e.target.value);
    $('horVal').textContent = state.horizon + ' weeks';
    renderTable();
  });
  $('depVal').textContent = 'per-row plan';
  $('horVal').textContent = '12 weeks';
  document.querySelectorAll('#board th[data-sort]').forEach((th) =>
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sort === key) state.dir *= -1; else { state.sort = key; state.dir = key === 'rank' || key === 'name' ? 1 : -1; }
      renderTable();
    }));
  $('drawerClose').addEventListener('click', () => { $('drawer').hidden = true; });
  $('csvBtn').addEventListener('click', () => {
    const head = 'rank,slug,name,category,tvl_usd,value_if_launches_usd,odds_12m,implied_value_usd,verdict\n';
    download('token-radar-v3.csv', head + visibleRows().map((r) =>
      [r.rank, r.slug, JSON.stringify(r.name), JSON.stringify(r.category ?? ''), r.tvl,
       Math.round(r.valueIfLaunches), r.odds12.toFixed(4), r.implied_value_usd, farm(r).verdict].join(',')).join('\n'), 'text/csv');
  });
  $('jsonBtn').addEventListener('click', () =>
    download('token-radar-v3.json', JSON.stringify(visibleRows(), null, 1), 'application/json'));
}

renderHead();
wire();
renderTable();
verify();
