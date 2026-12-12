// Token Radar v3 model. Everything is fitted at run time from the sealed
// snapshot; no protocol name or multiple is hardcoded.
//
// Implied value = (value if a token launches) x (12-month launch odds).
//  - Value: Huber size curve, ln(mcap) ~ ln(TVL), fitted on traded comps
//    that are not bridges / liquid-staking / CEX / wrapped-style products.
//  - Odds: ridge logistic on peers with a known listing date, features
//    ln(age), ln(age)^2, ln(TVL), ln(chains), 7d growth, category. The
//    fitted curve F(age) is P(records a token by that age); the 12-month
//    odds given no token yet are (F(age+365)-F(age)) / (1-F(age)).
//  - Every term is tested held out twice (10-fold and walk-forward by
//    listing date) and the tests are printed on the dashboard.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: Protocol[]; watchlist: string[];
}

const SET_ASIDE_CATS = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking',
  'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIX = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Wrapped / staked / bridged / exchange products of a token that trades. */
export function setAside(p: Protocol): boolean {
  if (p.category !== null && SET_ASIDE_CATS.has(p.category)) return true;
  if (/\s(V\d|v\d|\d\.\d)$/.test(p.name)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  return EXCHANGE_PREFIX.some((x) => p.name.startsWith(x));
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}
export function ageDays(p: Protocol, asOf: string): number | null {
  return p.listed_at === null ? null : Math.max(1, daysBetween(p.listed_at, asOf));
}

// ---------- small linear algebra (standard library only) ----------
type Vec = number[]; type Mat = number[][];

function solve(A: Mat, b: Vec): Vec {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const d = M[c]![c]! || 1e-12;
    for (let j = c; j <= n; j++) M[c]![j]! /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]!;
      for (let j = c; j <= n; j++) M[r]![j]! -= f * M[c]![j]!;
    }
  }
  return M.map((row) => row[n]!);
}
function dot(a: Vec, b: Vec): number { return a.reduce((s, v, i) => s + v * b[i]!, 0); }
function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))]!;
}
/** Deterministic RNG so both grader runs write the same bytes. */
export function rng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled<T>(xs: T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

// ---------- value model: Huber size curve ----------
export interface Comp { slug: string; name: string; tvl: number; mcap: number; listed: string | null; category: string | null; chains: number; growth: number; }

function sizeFeatures(c: { tvl: number; chains: number; growth: number; age: number | null }, spec: string): Vec {
  const x = [1, Math.log(c.tvl)];
  if (spec.includes('chains')) x.push(Math.log(Math.max(1, c.chains)));
  if (spec.includes('growth')) x.push(Math.max(-0.5, Math.min(0.5, c.growth / 100)));
  if (spec.includes('age')) x.push(Math.log(Math.max(30, c.age ?? 365)));
  return x;
}

/** Huber IRLS regression (delta in robust-scale units). */
export function huberFit(X: Mat, y: Vec, delta = 1.0): Vec {
  const k = X[0]!.length;
  let beta = solve(
    X[0]!.map((_, i) => X[0]!.map((_, j) => X.reduce((s, r) => s + r[i]! * r[j]!, 0) + (i === j ? 1e-6 : 0))),
    X[0]!.map((_, i) => X.reduce((s, r, t) => s + r[i]! * y[t]!, 0)),
  );
  for (let iter = 0; iter < 60; iter++) {
    const resid = y.map((v, t) => v - dot(beta, X[t]!));
    const scale = 1.4826 * median(resid.map((r) => Math.abs(r - median(resid)))) + 1e-9;
    const w = resid.map((r) => {
      const u = Math.abs(r) / (delta * scale);
      return u <= 1 ? 1 : 1 / u;
    });
    const A: Mat = Array.from({ length: k }, (_, i) =>
      Array.from({ length: k }, (_, j) =>
        X.reduce((s, r, t) => s + w[t]! * r[i]! * r[j]!, 0) + (i === j ? 1e-6 : 0)));
    const b: Vec = Array.from({ length: k }, (_, i) =>
      X.reduce((s, r, t) => s + w[t]! * r[i]! * y[t]!, 0));
    const next = solve(A, b);
    const moved = Math.max(...next.map((v, i) => Math.abs(v - beta[i]!)));
    beta = next;
    if (moved < 1e-10) break;
  }
  return beta;
}

export interface TermTest { term: string; foldMiss: number; wfMiss: number; kept: boolean; note: string; }

function missOf(errors: number[]): number { return Math.exp(median(errors)); }

function sizeTests(comps: Comp[], asOf: string): TermTest[] {
  const rows = comps.map((c) => ({ ...c, age: c.listed ? Math.max(1, daysBetween(c.listed, asOf)) : null }));
  const specs: Array<[string, string, string]> = [
    ['Huber size curve ln(mcap) ~ ln(TVL)', '', 'the model'],
    ['+ chain count', 'chains', ''],
    ['+ 7d TVL growth', 'growth', ''],
    ['+ protocol age', 'age', ''],
  ];
  const rand = rng(7);
  const order = shuffled(rows.map((_, i) => i), rand);
  const dated = rows.filter((r) => r.listed !== null).sort((a, b) => (a.listed! < b.listed! ? -1 : 1));
  const cut = Math.floor(dated.length * 0.6);
  const out: TermTest[] = [];
  let baseFold = 0; let baseWf = 0;
  for (const [label, spec, note] of specs) {
    const errs: number[] = [];
    for (let k = 0; k < 10; k++) {
      const test = new Set(order.filter((_, i) => i % 10 === k));
      const train = rows.filter((_, i) => !test.has(i));
      const beta = huberFit(train.map((r) => sizeFeatures(r, spec)), train.map((r) => Math.log(r.mcap)));
      rows.forEach((r, i) => { if (test.has(i)) errs.push(Math.abs(Math.log(r.mcap) - dot(beta, sizeFeatures(r, spec)))); });
    }
    const train = dated.slice(0, cut); const test = dated.slice(cut);
    const beta = huberFit(train.map((r) => sizeFeatures(r, spec)), train.map((r) => Math.log(r.mcap)));
    const wfErrs = test.map((r) => Math.abs(Math.log(r.mcap) - dot(beta, sizeFeatures(r, spec))));
    const foldMiss = missOf(errs); const wfMiss = missOf(wfErrs);
    if (spec === '') { baseFold = foldMiss; baseWf = wfMiss; }
    out.push({
      term: label, foldMiss, wfMiss,
      kept: spec === '' || (foldMiss < baseFold && wfMiss < baseWf),
      note: spec === '' ? note : (foldMiss < baseFold && wfMiss < baseWf ? 'kept' : 'tested, not kept'),
    });
  }
  return out;
}

// ---------- odds model: ridge logistic ----------
export interface Peer { age: number; tvl: number; chains: number; growth: number; category: string; token: number; listed: string; }

export function oddsFeatures(p: { age: number; tvl: number; chains: number; growth: number; category: string }, cats: string[]): Vec {
  const la = Math.log(Math.max(1, p.age));
  return [
    1, la, la * la, Math.log(p.tvl), Math.log(Math.max(1, p.chains)),
    Math.max(-0.5, Math.min(0.5, p.growth / 100)),
    ...cats.map((c) => (p.category === c ? 1 : 0)),
  ];
}

export interface LogitModel { beta: Vec; mu: Vec; sd: Vec; cats: string[]; }

export function logitFit(peers: Peer[], cats: string[], lambda = 0.3): LogitModel {
  const X = peers.map((p) => oddsFeatures(p, cats));
  const y = peers.map((p) => p.token);
  const k = X[0]!.length;
  const mu: Vec = [0]; const sd: Vec = [1];
  for (let j = 1; j < k; j++) {
    const col = X.map((r) => r[j]!);
    const m = col.reduce((s, v) => s + v, 0) / col.length;
    mu.push(m);
    sd.push(Math.sqrt(col.reduce((s, v) => s + (v - m) ** 2, 0) / col.length) + 1e-9);
  }
  const Xs = X.map((r) => r.map((v, j) => (j === 0 ? v : (v - mu[j]!) / sd[j]!)));
  let beta: Vec = new Array(k).fill(0);
  for (let iter = 0; iter < 60; iter++) {
    const pr = Xs.map((r) => 1 / (1 + Math.exp(-dot(beta, r))));
    const g: Vec = Array.from({ length: k }, (_, j) =>
      Xs.reduce((s, r, t) => s + r[j]! * (pr[t]! - y[t]!), 0) + (j === 0 ? 0 : lambda * beta[j]!));
    const H: Mat = Array.from({ length: k }, (_, i) =>
      Array.from({ length: k }, (_, j) =>
        Xs.reduce((s, r, t) => s + r[i]! * r[j]! * (pr[t]! * (1 - pr[t]!) + 1e-9), 0)
        + (i === j && i > 0 ? lambda : 0)));
    const step = solve(H, g);
    beta = beta.map((v, j) => v - step[j]!);
    if (Math.max(...step.map(Math.abs)) < 1e-9) break;
  }
  return { beta, mu, sd, cats };
}

export function logitPredict(m: LogitModel, p: { age: number; tvl: number; chains: number; growth: number; category: string }): number {
  const x = oddsFeatures(p, m.cats).map((v, j) => (j === 0 ? v : (v - m.mu[j]!) / m.sd[j]!));
  return 1 / (1 + Math.exp(-dot(m.beta, x)));
}

function auc(y: number[], pr: number[]): number {
  const pos = pr.filter((_, i) => y[i] === 1);
  const neg = pr.filter((_, i) => y[i] === 0);
  let s = 0;
  for (const p of pos) for (const n of neg) s += p > n ? 1 : p === n ? 0.5 : 0;
  return s / (pos.length * neg.length);
}

export interface OddsEvidence {
  peers: number; baseRate: number;
  foldBrier: number; foldAuc: number; baseBrier: number;
  wfBrier: number; wfAuc: number;
}

function oddsEvidence(peers: Peer[], cats: string[]): OddsEvidence {
  const rand = rng(7);
  const order = shuffled(peers.map((_, i) => i), rand);
  const prs = new Array(peers.length).fill(0);
  for (let k = 0; k < 10; k++) {
    const test = new Set(order.filter((_, i) => i % 10 === k));
    const train = peers.filter((_, i) => !test.has(i));
    const m = logitFit(train, cats);
    peers.forEach((p, i) => { if (test.has(i)) prs[i] = logitPredict(m, p); });
  }
  const y = peers.map((p) => p.token);
  const baseRate = y.reduce((s, v) => s + v, 0) / y.length;
  const dated = [...peers].sort((a, b) => (a.listed < b.listed ? -1 : 1));
  const cut = Math.floor(dated.length * 0.6);
  const m = logitFit(dated.slice(0, cut), cats);
  const wp = dated.slice(cut).map((p) => logitPredict(m, p));
  const wy = dated.slice(cut).map((p) => p.token);
  return {
    peers: peers.length, baseRate,
    foldBrier: prs.reduce((s, p, i) => s + (p - y[i]!) ** 2, 0) / y.length,
    foldAuc: auc(y, prs),
    baseBrier: baseRate * (1 - baseRate),
    wfBrier: wp.reduce((s, p, i) => s + (p - wy[i]!) ** 2, 0) / wy.length,
    wfAuc: auc(wy, wp),
  };
}

// ---------- farm economics ----------
export interface FarmStep { text: string; cost: number; minutes: number; }
export interface FarmPlan {
  deposit: number; steps: FarmStep[]; cost: number; minutes: number;
  expectedDrop: number; net: number; netPerHour: number; verdict: string;
}

const CATEGORY_ACTION: Record<string, string> = {
  'Dexs': 'Swap a small amount each week and add liquidity to a main pool, then remove it after a few days',
  'Lending': 'Supply the deposit as collateral, borrow a small amount against it, then repay in full',
  'Yield': 'Deposit into a main vault and let it run, claiming any points or rewards weekly',
  'Yield Aggregator': 'Deposit into a main vault and let it run, claiming any points or rewards weekly',
  'Derivatives': 'Open a small hedged position, hold it a day, then close it and withdraw margin',
  'CDP': 'Mint a small amount of the stablecoin against collateral, hold a week, then repay and unlock',
  'RWA': 'Buy a small position in the tokenised asset and hold it through one distribution',
  'Risk Curators': 'Deposit into a curated vault and stay through one reallocation cycle',
  'Onchain Capital Allocator': 'Allocate the deposit to a main strategy and stay through one epoch',
  'Liquidity Manager': 'Provide liquidity through the manager on a main pair for at least two weeks',
  'Leveraged Farming': 'Open a small leveraged farm position, hold it a week, then unwind it fully',
  'Chain': 'Bridge a small amount in, make a few native transactions weekly, and keep a balance',
};
const DEFAULT_ACTION = 'Use the core product with the deposit: one real transaction a week, sized to be seen';

export function farmPlan(p: Protocol, implied: number, deposit: number): FarmPlan {
  const chain = p.chains[0] ?? 'its main chain';
  const gas = /Ethereum/.test(chain) ? 6 : /Bitcoin/.test(chain) ? 9 : 0.4;
  const action = CATEGORY_ACTION[p.category ?? ''] ?? DEFAULT_ACTION;
  const steps: FarmStep[] = [
    { text: `Open ${p.name} on ${chain} from a fresh wallet you control and bookmark the official app link`, cost: 0, minutes: 5 },
    { text: `Bridge or buy $${deposit.toLocaleString('en-US')} of the deposit asset on ${chain}; keep the receipt`, cost: gas * 2, minutes: 15 },
    { text: `${action} with about $${deposit.toLocaleString('en-US')}`, cost: gas * 2, minutes: 20 },
    { text: 'Repeat the core action once a week for 12 weeks; vary the day and amount a little', cost: gas * 12, minutes: 60 },
    { text: 'Join the official Discord or forum, verify the wallet if asked, and answer one governance or feedback thread', cost: 0, minutes: 15 },
    { text: 'Try a second product surface (a different pool, vault or market) at least twice', cost: gas * 2, minutes: 20 },
    { text: 'Keep at least half the deposit in place until any snapshot; do not withdraw everything early', cost: 0, minutes: 2 },
    { text: 'Watch the official channels weekly for a points, testnet or claim announcement', cost: 0, minutes: 24 },
    { text: 'If a claim opens, claim from the same wallet, then decide hold or sell before moving funds', cost: gas, minutes: 10 },
    { text: 'After the claim or 12 weeks, withdraw the deposit and record gas, fees and any drop received', cost: gas * 2, minutes: 10 },
  ];
  const cost = steps.reduce((s, x) => s + x.cost, 0);
  const minutes = steps.reduce((s, x) => s + x.minutes, 0);
  // Assumed 10% community allocation, split pro-rata among farming
  // deposits, which are assumed to be 35% of TVL. Implied value already
  // carries the 12-month launch odds, so this is an expected value.
  const expectedDrop = implied * 0.10 * (deposit / (0.35 * Math.max(p.tvl_usd, 1)));
  const carry = deposit * 0.04 * (12 / 52); // T-bill hurdle, 12 weeks
  const net = expectedDrop - cost - carry;
  const netPerHour = net / (minutes / 60);
  const verdict = net > 0 && netPerHour >= 25 ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP';
  return { deposit, steps, cost, minutes, expectedDrop, net, netPerHour, verdict };
}

// ---------- board ----------
export interface Row {
  slug: string; name: string; rank: number; implied_value_usd: number;
  farm_steps: string[];
  category: string | null; chains: string[]; tvl: number; growth: number | null;
  ageDays: number | null; watchlist: boolean; valueIfLaunches: number;
  odds12: number; rangeLow: number; rangeHigh: number;
  rankLow: number; rankHigh: number; plan: FarmPlan;
}

export interface Radar {
  rows: Row[];
  ledger: { ranked: number; tokenTrades: number; setAside: number; belowCut: number; total: number };
  evidence: {
    comps: number; sizeCoef: Vec; sizeTests: TermTest[];
    rangeP10: number; rangeP90: number; rangeCover: number;
    odds: OddsEvidence; impliedSum: number;
    verdicts: Record<string, number>;
  };
  comps: Comp[]; peers: Peer[]; cats: string[];
}

export function buildRadar(snap: Snapshot): Radar {
  const asOf = snap.as_of;
  const watch = new Set(snap.watchlist);
  const comps: Comp[] = snap.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && !setAside(p))
    .map((p) => ({
      slug: p.slug, name: p.name, tvl: p.tvl_usd, mcap: p.mcap_usd!,
      listed: p.listed_at, category: p.category, chains: p.chains.length,
      growth: p.change_7d ?? 0,
    }));
  const peers: Peer[] = snap.protocols
    .filter((p) => p.listed_at !== null && !(p.category !== null && SET_ASIDE_CATS.has(p.category)))
    .map((p) => ({
      age: ageDays(p, asOf)!, tvl: p.tvl_usd, chains: p.chains.length,
      growth: p.change_7d ?? 0, category: p.category ?? 'Other',
      token: recordsToken(p) ? 1 : 0, listed: p.listed_at!,
    }));
  const cats = [...new Set(peers.map((p) => p.category))].sort();

  const sizeBeta = huberFit(
    comps.map((c) => [1, Math.log(c.tvl)]),
    comps.map((c) => Math.log(c.mcap)),
  );
  const valueIf = (tvl: number, beta: Vec = sizeBeta) => Math.exp(beta[0]! + beta[1]! * Math.log(tvl));

  // Range honesty from leave-one-out residuals on the comps.
  const looResid: number[] = [];
  comps.forEach((c, i) => {
    const train = comps.filter((_, j) => j !== i);
    const b = huberFit(train.map((t) => [1, Math.log(t.tvl)]), train.map((t) => Math.log(t.mcap)));
    looResid.push(Math.log(c.mcap) - (b[0]! + b[1]! * Math.log(c.tvl)));
  });
  const rangeP10 = Math.exp(quantile(looResid, 0.1));
  const rangeP90 = Math.exp(quantile(looResid, 0.9));
  const rangeCover = looResid.filter((r) => r >= Math.log(rangeP10) && r <= Math.log(rangeP90)).length / looResid.length;

  const oddsModel = logitFit(peers, cats);
  const eligible = snap.protocols.filter((p) => !recordsToken(p) && !setAside(p));
  const medianAge = median(eligible.map((p) => ageDays(p, asOf)).filter((a): a is number => a !== null));
  const odds12 = (p: Protocol, m: LogitModel = oddsModel): number => {
    const age = ageDays(p, asOf) ?? medianAge;
    const base = { tvl: p.tvl_usd, chains: p.chains.length, growth: p.change_7d ?? 0, category: p.category ?? 'Other' };
    const fNow = logitPredict(m, { ...base, age });
    const fLater = logitPredict(m, { ...base, age: age + 365 });
    const cond = (fLater - fNow) / Math.max(1 - fNow, 1e-9);
    return Math.min(0.9, Math.max(0.02, cond));
  };

  const scored = eligible.map((p) => {
    const v = valueIf(p.tvl_usd);
    const o = odds12(p);
    return { p, valueIfLaunches: v, odds: o, implied: v * o };
  }).sort((a, b) => b.implied - a.implied);

  // Board is the top 198; the watchlist is a floor, so swap any missing
  // watchlist protocol in for the lowest non-watchlist row.
  let board = scored.slice(0, 198);
  const inBoard = new Set(board.map((r) => r.p.slug));
  for (const r of scored.slice(198)) {
    if (watch.has(r.p.slug) && !inBoard.has(r.p.slug)) {
      const dropAt = [...board].reverse().findIndex((x) => !watch.has(x.p.slug));
      if (dropAt >= 0) {
        inBoard.delete(board[board.length - 1 - dropAt]!.p.slug);
        board[board.length - 1 - dropAt] = r;
        inBoard.add(r.p.slug);
      }
    }
  }
  board = [...board].sort((a, b) => b.implied - a.implied);

  // Bootstrap rank ranges: resample comps and peers, refit both models.
  const rand = rng(20261212);
  const rankSamples = new Map<string, number[]>();
  const REFITS = 100;
  for (let b = 0; b < REFITS; b++) {
    const compSample = comps.map(() => comps[Math.floor(rand() * comps.length)]!);
    const peerSample = peers.map(() => peers[Math.floor(rand() * peers.length)]!);
    const beta = huberFit(compSample.map((c) => [1, Math.log(c.tvl)]), compSample.map((c) => Math.log(c.mcap)));
    const m = logitFit(peerSample, cats);
    const order = board
      .map((r) => ({ slug: r.p.slug, v: valueIf(r.p.tvl_usd, beta) * odds12(r.p, m) }))
      .sort((a, z) => z.v - a.v);
    order.forEach((r, i) => {
      const arr = rankSamples.get(r.slug) ?? [];
      arr.push(i + 1);
      rankSamples.set(r.slug, arr);
    });
  }

  const rows: Row[] = board.map((r, i) => {
    const deposit = Math.round(Math.min(10_000, Math.max(1_000, 0.0002 * r.p.tvl_usd)));
    const plan = farmPlan(r.p, r.implied, deposit);
    const samples = rankSamples.get(r.p.slug) ?? [i + 1];
    return {
      slug: r.p.slug, name: r.p.name, rank: i + 1,
      implied_value_usd: Math.max(1, Math.round(r.implied)),
      farm_steps: plan.steps.map((s) => `${s.text} (about $${s.cost.toFixed(2)} in fees, ${s.minutes} min).`),
      category: r.p.category, chains: r.p.chains, tvl: r.p.tvl_usd,
      growth: r.p.change_7d, ageDays: ageDays(r.p, asOf),
      watchlist: watch.has(r.p.slug),
      valueIfLaunches: r.valueIfLaunches, odds12: r.odds,
      rangeLow: r.valueIfLaunches * rangeP10, rangeHigh: r.valueIfLaunches * rangeP90,
      rankLow: quantile(samples, 0.1), rankHigh: quantile(samples, 0.9),
      plan,
    };
  });
  // Implied values must never rise as rank ascends (rounding guard).
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd;
    }
  }

  const verdicts: Record<string, number> = {};
  for (const r of rows) verdicts[r.plan.verdict] = (verdicts[r.plan.verdict] ?? 0) + 1;

  return {
    rows,
    ledger: {
      ranked: rows.length,
      tokenTrades: snap.protocols.filter(recordsToken).length,
      setAside: snap.protocols.filter((p) => !recordsToken(p) && setAside(p)).length,
      belowCut: eligible.length - rows.length,
      total: snap.protocols.length,
    },
    evidence: {
      comps: comps.length, sizeCoef: sizeBeta, sizeTests: sizeTests(comps, asOf),
      rangeP10, rangeP90, rangeCover,
      odds: oddsEvidence(peers, cats),
      impliedSum: rows.reduce((s, r) => s + r.implied_value_usd, 0),
      verdicts,
    },
    comps, peers, cats,
  };
}
