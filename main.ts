// Token Radar v3 entry (Node 22, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>),
// fits the model in lib/model.ts at run time, writes the ranked board to
// /output/board.json, the dashboard data to /output/data.js, copies
// dashboard/ and screenshots/ to /output, and writes /output/dossier.json
// with the vendored make.fun library.
//
// Local run:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadar, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function snapshotPath(): string {
  const given = arg('input', '');
  if (given) {
    return existsSync(given) && statSync(given).isDirectory() ? join(given, 'snapshot.json') : given;
  }
  if (existsSync('/input/snapshot.json')) return '/input/snapshot.json';
  return join(here, 'input', 'snapshot.json');
}

function copyTree(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    const dst = join(to, name);
    if (statSync(src).isDirectory()) copyTree(src, dst);
    else copyFileSync(src, dst);
  }
}

function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  mkdirSync(outDir, { recursive: true });

  const snap = JSON.parse(readFileSync(snapshotPath(), 'utf8')) as Snapshot;
  const radar = buildRadar(snap);

  const board = {
    model: 'radar-v3: Huber size curve x conditional 12-month launch odds',
    as_of: snap.as_of,
    rows: radar.rows.map((r) => ({
      slug: r.slug, name: r.name, rank: r.rank,
      implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps,
      category: r.category, chains: r.chains, tvl_usd: r.tvl,
      value_if_launches_usd: Math.round(r.valueIfLaunches),
      odds_12m: Number(r.odds12.toFixed(4)),
      verdict: r.plan.verdict,
    })),
  };
  writeFileSync(join(outDir, 'board.json'), JSON.stringify(board, null, 1));

  // Dashboard data: the board, the evidence, and the comps/peers the page
  // refits in the browser to verify the numbers it shows.
  const data = {
    asOf: snap.as_of, source: snap.source, floorUsd: snap.floor_usd,
    ledger: radar.ledger, evidence: radar.evidence, cats: radar.cats,
    rows: radar.rows,
    comps: radar.comps.map((c) => [c.slug, c.tvl, c.mcap]),
    peers: radar.peers.map((p) => [p.age, p.tvl, p.chains, p.growth, p.category, p.token]),
  };
  writeFileSync(join(outDir, 'data.js'), `window.RADAR = ${JSON.stringify(data)};\n`);

  copyTree(join(here, 'dashboard'), join(outDir, 'dashboard'));
  copyTree(join(here, 'screenshots'), join(outDir, 'screenshots'));
  writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, { text_max_bytes: 65_536 }));

  const top = radar.rows[0]!;
  console.log(
    `radar-v3: ${radar.rows.length} rows, implied $${(radar.evidence.impliedSum / 1e6).toFixed(0)}M, ` +
    `top ${top.name} $${(top.implied_value_usd / 1e6).toFixed(1)}M, ` +
    `ledger ${radar.ledger.ranked}+${radar.ledger.tokenTrades}+${radar.ledger.setAside}+${radar.ledger.belowCut}=${radar.ledger.total}`,
  );
}

main();
