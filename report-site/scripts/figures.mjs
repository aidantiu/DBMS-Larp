// Draws the report's figures as static SVG files in public/figures/.
// Every number below is copied from a results file in the project repository;
// the source is named next to each data block. Run: node scripts/figures.mjs
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = 'public/figures';
mkdirSync(OUT, { recursive: true });

const C = {
  ink: '#191919',
  muted: '#666666',
  grid: '#e6e6e6',
  axis: '#bdbdbd',
  s1: '#257de0', // categorical slot 1 (blue)
  s2: '#f47230', // categorical slot 2 (orange)
  soft: '#f4f6f8',
};
const FONT = "font-family=\"'Segoe UI', system-ui, -apple-system, Roboto, Arial, sans-serif\"";

const svg = (w, h, body, label) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${label}" ${FONT}>
<rect width="${w}" height="${h}" fill="#fff"/>
${body}
</svg>
`;
const text = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 12}" fill="${o.fill ?? C.ink}" text-anchor="${o.anchor ?? 'start'}"${o.weight ? ` font-weight="${o.weight}"` : ''}${o.baseline ? ` dominant-baseline="${o.baseline}"` : ''}>${s}</text>`;
// Hover layer, used by the web page only: an invisible hit area that carries the
// tooltip text in data-tip (lines split by "|"), and an optional crosshair line.
const esc = (t) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const hit = (x, y, w, h, tip, cross) =>
  `<g class="hit" data-tip="${esc(tip)}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="transparent"/>` +
  (cross ? `<line class="xh" x1="${cross}" x2="${cross}" y1="${y}" y2="${y + h}" stroke="${C.muted}" stroke-width="1" opacity="0"/>` : '') + '</g>';
const STEP = { A0: 'Baseline', A1: 'Connection pool', A1b: 'Dead rows removed', A2: 'B-tree indexes', A3: 'Keyset paging', A4: 'One rank query per page', A5: 'Trigram search index', A6: 'Normalized tables', A7: 'Full-text search', A8: '16 partitions', A8b: 'Server ID in messages', A10: 'Batched writes', A11: 'Rank buckets' };
const fmt = (n) => n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 3 : n < 10 ? 2 : 1 });

// ---------------------------------------------------------------------------
// Figure: queries per channel page, baseline versus Mode 2
// Source: docs/onboarding/01-project-overview.md ("1 message query + 50 rank queries")
{
  const W = 680, sq = 9, gap = 2, x0 = 150;
  const row = (y, label, sub, n, caption) => {
    let b = text(0, y + 4, label, { weight: 600, size: 13 }) + text(0, y + 21, sub, { fill: C.muted, size: 11 });
    for (let i = 0; i < n; i++) {
      const col = i % 26, r = Math.floor(i / 26);
      b += `<rect x="${x0 + col * (sq + gap)}" y="${y - 8 + r * (sq + gap)}" width="${sq}" height="${sq}" rx="2" fill="${i === 0 ? C.ink : C.s1}"/>`;
    }
    b += text(x0 + 26 * (sq + gap) + 14, y + 6, caption, { size: 13, weight: 600 });
    return b;
  };
  let body = row(24, 'Baseline (A0)', 'one rank query per author', 51, '51 queries');
  body += row(84, 'Mode 2 (A11)', 'one rank query per page', 2, '2 queries');
  body += `<rect x="${x0}" y="124" width="${sq}" height="${sq}" rx="2" fill="${C.ink}"/>` + text(x0 + 16, 132, 'message query', { size: 11, fill: C.muted });
  body += `<rect x="${x0 + 120}" y="124" width="${sq}" height="${sq}" rx="2" fill="${C.s1}"/>` + text(x0 + 136, 132, 'rank query', { size: 11, fill: C.muted });
  body += hit(0, 6, W, 48, 'Baseline (A0)|1 message query + 50 rank queries, one per author');
  body += hit(0, 66, W, 40, 'Mode 2 (A11)|1 message query + 1 rank query for all 50 authors');
  writeFileSync(`${OUT}/queries-per-page.svg`, svg(W, 142, body, 'Baseline runs 51 queries per channel page; Mode 2 runs 2.'));
}

// ---------------------------------------------------------------------------
// Figure: channel-page query time per step, log scale
// Source: docs/report/sql-host-a-analysis.md, "Plan observations" (one saved plan per step)
{
  const data = [
    ['A0', 295.603], ['A1', 271.913], ['A1b', 232.101], ['A2', 0.163], ['A3', 0.215], ['A4', 0.225],
    ['A5', 0.215], ['A6', 1.185], ['A7', 1.179], ['A8', 1.097], ['A8b', 1.064], ['A10', 1.125], ['A11', 1.281],
  ];
  const W = 680, left = 48, right = 70, top = 14, rowH = 22, H = top + data.length * rowH + 40;
  const lo = Math.log10(0.1), hi = Math.log10(1000);
  const X = (v) => left + ((Math.log10(v) - lo) / (hi - lo)) * (W - left - right);
  let body = '';
  for (const t of [0.1, 1, 10, 100, 1000]) {
    body += `<line x1="${X(t)}" x2="${X(t)}" y1="${top - 4}" y2="${top + data.length * rowH}" stroke="${C.grid}"/>`;
    body += text(X(t), top + data.length * rowH + 16, `${fmt(t)} ms`, { size: 11, fill: C.muted, anchor: 'middle' });
  }
  data.forEach(([step, v], i) => {
    const y = top + i * rowH + 4, h = rowH - 8;
    body += text(0, y + h / 2 + 4, step, { size: 12 });
    body += `<path d="M${X(0.1)} ${y}H${X(v) - 4}a4 4 0 0 1 4 4v${h - 8}a4 4 0 0 1 -4 4H${X(0.1)}Z" fill="${C.s1}"/>`;
    body += text(X(v) + 6, y + h / 2 + 4, `${Number(v.toPrecision(3))}`, { size: 11, fill: C.muted });
    body += hit(0, y - 4, W, rowH, `${step}: ${STEP[step]}|${v} ms for one channel-page query`);
  });
  body += `<line x1="${X(0.1)}" x2="${X(0.1)}" y1="${top - 4}" y2="${top + data.length * rowH}" stroke="${C.axis}"/>`;
  body += text(X(0.1), H - 6, 'Execution time of one saved plan (log scale)', { size: 11, fill: C.muted });
  writeFileSync(`${OUT}/channel-page-plan-time.svg`, svg(W, H, body, 'Channel-page query time per ablation step, log scale.'));
}

// ---------------------------------------------------------------------------
// Figure: Mode 2 latency against offered load, log scale
// Source: results/final/gate-report.md, run 20261218T183134Z-998823
{
  const pts = [
    [100, 35.2, 65.1], [200, 39.5, 80.8], [300, 71.9, 211.2], [400, 4920.3, 6306.4],
    [600, 8496.2, 10335.8], [800, 9337.3, 12677.4], [1000, 5977.2, 11957.1],
  ];
  const served = { 100: 100, 200: 200, 300: 300, 400: 380, 600: 383, 800: 357, 1000: 212 };
  const W = 680, H = 330, left = 62, right = 52, top = 16, bottom = 46;
  const X = (v) => left + ((v - 0) / 1000) * (W - left - right);
  const lo = Math.log10(10), hi = Math.log10(20000);
  const Y = (v) => top + (1 - (Math.log10(v) - lo) / (hi - lo)) * (H - top - bottom);
  let body = '';
  // failing region, right of the knee
  body += `<rect x="${(X(300) + X(400)) / 2}" y="${top}" width="${X(1000) + 10 - (X(300) + X(400)) / 2}" height="${H - top - bottom}" fill="${C.soft}"/>`;
  for (const t of [10, 100, 1000, 10000]) {
    body += `<line x1="${left}" x2="${W - right + 10}" y1="${Y(t)}" y2="${Y(t)}" stroke="${C.grid}"/>`;
    body += text(left - 8, Y(t) + 4, t >= 1000 ? `${t / 1000} s` : `${t} ms`, { size: 11, fill: C.muted, anchor: 'end' });
  }
  for (const [x] of pts) body += text(X(x), H - bottom + 18, fmt(x), { size: 11, fill: C.muted, anchor: 'middle' });
  body += text((left + W - right) / 2, H - 8, 'Offered load (requests per second)', { size: 11, fill: C.muted, anchor: 'middle' });
  body += `<line x1="${left}" x2="${W - right + 10}" y1="${H - bottom}" y2="${H - bottom}" stroke="${C.axis}"/>`;
  // targets
  for (const [v, s] of [[200, 'p95 target 200 ms'], [400, 'p99 target 400 ms']]) {
    body += `<line x1="${left}" x2="${W - right + 10}" y1="${Y(v)}" y2="${Y(v)}" stroke="${C.ink}" stroke-dasharray="4 4" stroke-width="1"/>`;
    body += text(left + 6, Y(v) - 5, s, { size: 11, fill: C.ink });
  }
  // series
  const line = (i, color) =>
    `<polyline points="${pts.map((p) => `${X(p[0])},${Y(p[i])}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>` +
    pts.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[i])}" r="4.5" fill="${color}" stroke="#fff" stroke-width="2"/>`).join('');
  body += line(2, C.s2) + line(1, C.s1);
  const last = pts.at(-1);
  body += text(X(1000) + 10, Y(last[2]) + 4, 'p99', { size: 12, weight: 600 });
  body += text(X(1000) + 10, Y(last[1]) + 4, 'p95', { size: 12, weight: 600 });
  // knee annotation
  body += `<line x1="${X(300)}" x2="${X(300)}" y1="${Y(71.9) + 7}" y2="${Y(25)}" stroke="${C.ink}"/>`;
  body += text(X(300) + 6, Y(25) + 4, 'Highest passing load: 300', { size: 11, weight: 600 });
  body += text((X(300) + X(400)) / 2 + 8, top + 16, 'Fails target', { size: 11, fill: C.muted });
  const ms = (v) => (v >= 1000 ? `${fmt(v / 1000)} s` : `${v} ms`);
  for (const [x, p95, p99] of pts)
    body += hit(X(x) - 30, top, 60, H - top - bottom, `${fmt(x)} requests per second offered|Served ${served[x]}|p95 ${ms(p95)} · p99 ${ms(p99)}|${p95 < 200 && p99 < 400 ? 'Meets target' : 'Fails target'}`, X(x));
  writeFileSync(`${OUT}/mode2-latency.svg`, svg(W, H, body, 'Mode 2 server-side p95 and p99 latency against offered load.'));
}

// ---------------------------------------------------------------------------
// Figure: entity-relationship diagram of the Mode 2 (A11) schema
// Source: db/reference.sql, db/3nf_base.sql, db/migrations/ablation/A8.sql, A8b.sql, A11.sql
{
  const W = 700, H = 470, bw = 196, bh = 92;
  const box = (x, y, name, lines, note) => {
    let b = `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="6" fill="#fff" stroke="${C.ink}" stroke-width="1"/>`;
    b += `<path d="M${x} ${y + 6}a6 6 0 0 1 6 -6h${bw - 12}a6 6 0 0 1 6 6v18h-${bw}z" fill="${C.soft}"/>`;
    b += `<line x1="${x}" x2="${x + bw}" y1="${y + 24}" y2="${y + 24}" stroke="${C.ink}"/>`;
    b += text(x + 10, y + 16, name, { size: 12, weight: 700 });
    if (note) b += text(x + bw - 8, y + 16, note, { size: 10, fill: C.s1, anchor: 'end', weight: 600 });
    lines.forEach((l, i) => (b += text(x + 10, y + 42 + i * 16, l, { size: 11, fill: i === 0 ? C.ink : C.muted })));
    return b;
  };
  const A = 10, B = 242, Cc = 474;
  const y = [10, 128, 246, 364];
  let edges = '';
  const e = (d) => (edges += `<path d="${d}" fill="none" stroke="${C.muted}" stroke-width="1.2"/>`);
  // many-side marker: small fork at (x,y) pointing in direction dx
  const fork = (x, yy, dx) => `<path d="M${x} ${yy - 6}L${x + dx * 9} ${yy}L${x} ${yy + 6}" fill="none" stroke="${C.muted}" stroke-width="1.2"/>`;
  const usersY = y[1] + 46 + 59; // users box sits between rows 1 and 2
  // users (A) to server_members, messages, match_players (B)
  for (const [ty, dy] of [[y[0] + 46, -12], [y[2] + 46, 0], [y[3] + 46, 12]]) {
    const sy = usersY + dy;
    e(`M${A + bw} ${sy}H${A + bw + 16}V${ty}H${B}`);
    edges += fork(B, ty, -1);
  }
  // server_members -> servers (C top), same row
  e(`M${B + bw} ${y[0] + 46}H${Cc}`); edges += fork(B + bw, y[0] + 46, 1);
  // player_ratings -> server_members (vertical in B)
  e(`M${B + bw / 2} ${y[1]}V${y[0] + bh}`); edges += fork(B + bw / 2 - 6 + 6, y[1], 0) ;
  // rating_buckets -> servers (vertical in C)
  e(`M${Cc + bw / 2} ${y[1]}V${y[0] + bh}`);
  // messages -> channels, same row
  e(`M${B + bw} ${y[2] + 46}H${Cc}`); edges += fork(B + bw, y[2] + 46, 1);
  // match_players -> matches, same row
  e(`M${B + bw} ${y[3] + 46}H${Cc}`); edges += fork(B + bw, y[3] + 46, 1);
  // channels -> servers and matches -> servers, routed down the right edge
  e(`M${Cc + bw} ${y[2] + 40}H${W - 18}V${y[0] + 40}H${Cc + bw}`);
  e(`M${Cc + bw} ${y[3] + 40}H${W - 6}V${y[0] + 52}H${Cc + bw}`);
  edges += fork(Cc + bw, y[2] + 40, 1) + fork(Cc + bw, y[3] + 40, 1);
  // vertical many-forks for player_ratings and rating_buckets
  const vfork = (x, yy) => `<path d="M${x - 6} ${yy}L${x} ${yy - 9}L${x + 6} ${yy}" fill="none" stroke="${C.muted}" stroke-width="1.2"/>`;
  edges = edges.replace(fork(B + bw / 2, y[1], 0), '');
  edges += vfork(B + bw / 2, y[1]) + vfork(Cc + bw / 2, y[1]);

  let body = edges;
  body += box(A, usersY - 46, 'users', ['id (PK)', 'username']);
  body += box(B, y[0], 'server_members', ['server_id, user_id (PK)', 'joined_at']);
  body += box(B, y[1], 'player_ratings', ['server_id, user_id (PK)', 'mmr', 'index: server_id, mmr, user_id']);
  body += box(B, y[2], 'messages', ['channel_id, id (PK)', 'author_id, server_id, content', 'full-text index on content'], '16 partitions');
  body += box(B, y[3], 'match_players', ['match_id, user_id (PK)', 'team, mmr_before, mmr_after']);
  body += box(Cc, y[0], 'servers', ['id (PK)', 'name']);
  body += box(Cc, y[1], 'rating_buckets', ['server_id, bucket (PK)', 'players', 'one row per 25-MMR band'], 'A11');
  body += box(Cc, y[2], 'channels', ['id (PK)', 'server_id, name']);
  body += box(Cc, y[3], 'matches', ['id (PK)', 'server_id', 'idempotency_key (unique)']);
  writeFileSync(`${OUT}/schema.svg`, svg(W, H, body, 'Entity-relationship diagram of the Mode 2 schema.'));
}

// ---------------------------------------------------------------------------
// Figure: PostgreSQL CPU use per load step in the Mode 2 ladder
// Source: results/final/mode2/prometheus/pg_cpu-1797618694.json and pg_throttled-1797618694.json
// (run 20261218T183134Z-998823). Mean of each 2-minute step, skipping its first 30 s.
{
  const pts = [[100, 0.59, 1], [200, 1.13, 6], [300, 1.8, 36], [400, 2.48, 100], [600, 2.43, 100], [800, 2.04, 80], [1000, 1.19, 49]];
  const W = 680, H = 300, left = 62, right = 40, top = 22, bottom = 74;
  const X = (v) => left + (v / 1000) * (W - left - right);
  const Y = (v) => top + (1 - v / 3) * (H - top - bottom);
  let body = '';
  for (const t of [0, 1, 2, 3]) {
    body += `<line x1="${left}" x2="${W - right + 10}" y1="${Y(t)}" y2="${Y(t)}" stroke="${t === 0 ? C.axis : C.grid}"/>`;
    body += text(left - 8, Y(t) + 4, `${t} vCPU`, { size: 11, fill: C.muted, anchor: 'end' });
  }
  body += `<line x1="${left}" x2="${W - right + 10}" y1="${Y(2.5)}" y2="${Y(2.5)}" stroke="${C.ink}" stroke-dasharray="4 4"/>`;
  body += text(left + 6, Y(2.5) - 6, 'CPU limit 2.5 vCPU', { size: 11 });
  body += `<polyline points="${pts.map((p) => `${X(p[0])},${Y(p[1])}`).join(' ')}" fill="none" stroke="${C.s1}" stroke-width="2" stroke-linejoin="round"/>`;
  body += pts.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4.5" fill="${C.s1}" stroke="#fff" stroke-width="2"/>`).join('');
  const yx = H - bottom + 18, yt = H - bottom + 40;
  body += text(left - 8, yt + 4, 'Throttled', { size: 11, fill: C.muted, anchor: 'end' });
  for (const [x, , t] of pts) {
    body += text(X(x), yx, x.toLocaleString('en-US'), { size: 11, fill: C.muted, anchor: 'middle' });
    body += text(X(x), yt + 4, `${t}%`, { size: 11, anchor: 'middle', weight: t === 100 ? 700 : 400 });
  }
  body += text((left + W - right) / 2, H - 6, 'Offered load (requests per second)', { size: 11, fill: C.muted, anchor: 'middle' });
  for (const [x, c, t] of pts)
    body += hit(X(x) - 30, top, 60, H - top - bottom + 50, `${fmt(x)} requests per second offered|PostgreSQL CPU ${c} of 2.5 vCPU|Throttled in ${t}% of CPU periods`, X(x));
  writeFileSync(`${OUT}/mode2-cpu.svg`, svg(W, H, body, 'PostgreSQL CPU use rises with load and reaches its 2.5 vCPU limit at 400 requests per second.'));
}

console.log('Wrote figures to', OUT);
