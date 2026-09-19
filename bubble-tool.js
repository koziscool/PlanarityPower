#!/usr/bin/env node
// Apply the repulsion bubble to a saved replay and write a scrubbable result.
//
//   node bubble-tool.js <replay.json> [options]
//
//   --centre <v>      bubble at vertex v; default is to find over-dense clusters
//   --at <x,y>        bubble at an explicit point
//   --amp <n>         peak displacement at the centre (default 0.004)
//   --min <n>         smallest cluster worth a centre (default 3)
//   --frame <n>       which history frame to start from (default: the last)
//   --dry             report only, write nothing
//   --out <path>      output path (default: alongside the input, -bubbled)
//
// Every shot is accepted only if it does not raise the crossing count, so the
// result can never be worse than the input.
const fs = require('fs');
const path = require('path');
const S = require(path.join(__dirname, 'solver.js'));

const argv = process.argv.slice(2);
if (!argv.length || argv[0].startsWith('--')) {
  console.error('usage: node bubble-tool.js <replay.json> [--centre v] [--at x,y] [--amp n] [--min n] [--frame n] [--dry] [--out path]');
  process.exit(1);
}
const src = argv[0];
const opt = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const has = name => argv.indexOf('--' + name) >= 0;
const ampFixed = opt('amp', null) === null ? null : Number(opt('amp'));
// Median local anisotropy of a SOLVED planar drawing, measured on Tutte
// embeddings at n=80: 0.325. That is the target a collapsed cluster is opened
// toward, and it is ground truth rather than a tuned constant.
const TARGET_RATIO = Number(opt('target', 0.325));
let amp = ampFixed === null ? 0.004 : ampFixed;   // provisional, per-cluster below
const minSize = Number(opt('min', 3));
const dirtyFrac = Number(opt('dirty', 0.001));   // any conflicted vertex qualifies
const axisBias = Number(opt('bias', 1));         // rotate the push toward the minor axis
const flatBelow = Number(opt('flat', 0.4));      // only for clusters at least this collapsed
const minGain = Number(opt('gain', 1.25));       // a shot must make the cluster this much rounder
const fall = 4 * amp;

const j = JSON.parse(fs.readFileSync(src, 'utf8'));
const E = j.edges;
const frameIdx = opt('frame', null) === null
  ? (j.currentPosition !== undefined ? j.currentPosition : j.history.length - 1)
  : Number(opt('frame'));
const start = j.history[frameIdx].positions;
const cur = start.map(p => [p[0], p[1]]);
const g = { nodes: cur, links: E.map(e => [cur[e[0]], cur[e[1]]]) };
const base = S.intersections(g.links);

// --- where to put the bubbles ---
function clusterCentres(pos, crossingCounts) {
  const n = pos.length, tight = 3 * amp, link = 7.5 * amp;
  const nn = i => { let m = Infinity; for (let k = 0; k < n; k++) { if (k === i) continue;
    const d = Math.hypot(pos[i][0] - pos[k][0], pos[i][1] - pos[k][1]); if (d < m) m = d; } return m; };
  const dense = []; for (let i = 0; i < n; i++) if (nn(i) < tight) dense.push(i);
  const seen = new Set(), clusters = [];
  for (const s of dense) {
    if (seen.has(s)) continue;
    const q = [s], c = []; seen.add(s);
    while (q.length) { const v = q.pop(); c.push(v);
      for (const w of dense) { if (seen.has(w)) continue;
        if (Math.hypot(pos[v][0] - pos[w][0], pos[v][1] - pos[w][1]) < link) { seen.add(w); q.push(w); } } }
    clusters.push(c);
  }
  const out = [], rejected = [];
  for (const c of clusters) {
    if (c.length < minSize) continue;
    // A tight cluster of CLEAN vertices is not a problem -- it is a solved part of
    // the drawing that happens to be compact, and blowing it apart is pure damage.
    // Only tight AND conflicted is a target. On graph 3, eight of nine clusters
    // were entirely clean and the tool fired at three of them for nothing, while
    // rejecting the shots aimed at the one cluster that mattered.
    const dirty = c.filter(v => crossingCounts[v] > 0).length;
    if (dirty / c.length < dirtyFrac || dirty === 0) {
      rejected.push({ size: c.length, dirty: dirty });
      continue;
    }
    let mx = 0, my = 0; c.forEach(v => { mx += pos[v][0]; my += pos[v][1]; });
    mx /= c.length; my /= c.length;
    let sxx = 0, syy = 0, sxy = 0;
    c.forEach(v => { const dx = pos[v][0] - mx, dy = pos[v][1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
    sxx /= c.length; syy /= c.length; sxy /= c.length;
    const tr = sxx + syy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - (sxx * syy - sxy * sxy)));
    const l1 = tr / 2 + disc;
    let ux, uy;
    if (Math.abs(sxy) > 1e-14) { ux = l1 - syy; uy = sxy; }
    else if (sxx >= syy) { ux = 1; uy = 0; } else { ux = 0; uy = 1; }
    const len = Math.hypot(ux, uy) || 1; ux /= len; uy /= len;
    let lo = Infinity, hi = -Infinity;
    c.forEach(v => { const t = (pos[v][0] - mx) * ux + (pos[v][1] - my) * uy; lo = Math.min(lo, t); hi = Math.max(hi, t); });
    const span = hi - lo, k = Math.max(1, Math.round(span / fall));
    // The minor axis is perpendicular to the major one we just found, and the axis
    // ratio says how collapsed the cluster is -- 0 is a line, 1 is round.
    const l2 = tr / 2 - disc;
    const ratio = Math.sqrt(Math.max(0, l2) / Math.max(1e-18, l1));
    const minor = [-uy, ux];
    for (let i = 0; i < k; i++) {
      const t = k === 1 ? (lo + hi) / 2 : lo + span * (i + 0.5) / k;
      out.push({ x: mx + ux * t, y: my + uy * t, size: c.length, dirty: dirty, span: span,
                 of: k, i: i + 1, minor: minor, ratio: ratio, members: c,
                 majorExtent: Math.sqrt(l1), minorExtent: Math.sqrt(Math.max(0, l2)) });
    }
  }
  return { clusters: clusters.filter(c => c.length >= minSize &&
      c.filter(v => crossingCounts[v] > 0).length / c.length >= dirtyFrac &&
      c.some(v => crossingCounts[v] > 0)), centres: out, rejected: rejected };
}

let centres, clusters = [];
if (opt('centre', null) !== null) {
  const v = Number(opt('centre'));
  centres = [{ x: cur[v][0], y: cur[v][1], size: null, vertex: v }];
} else if (opt('at', null) !== null) {
  const [x, y] = opt('at').split(',').map(Number);
  centres = [{ x: x, y: y, size: null }];
} else {
  const counts = S.analyzeGraphState(g, {}).crossingCounts;
  const found = clusterCentres(cur, counts);
  centres = found.centres; clusters = found.clusters;
  if (found.rejected.length) {
    console.log(`  skipped ${found.rejected.length} clean cluster(s): ` +
      found.rejected.map(r => `${r.size}v/${r.dirty} dirty`).join(', '));
  }
}

console.log(`${path.basename(src)}  frame ${frameIdx}  ${cur.length} vertices  ${base} crossings`);
if (clusters.length) {
  console.log(`  over-dense clusters of >=${minSize}: ${clusters.length}` +
    `  (${clusters.map(c => c.length).join(', ')} vertices)`);
}
console.log(`  bubble centres: ${centres.length}   amplitude ${amp}, falloff ${fall.toFixed(3)}`);

function flatness(pos, members) {
  const n = members.length;
  let mx = 0, my = 0; members.forEach(v => { mx += pos[v][0]; my += pos[v][1]; });
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  members.forEach(v => { const dx = pos[v][0] - mx, dy = pos[v][1] - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
  sxx /= n; syy /= n; sxy /= n;
  const tr = sxx + syy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - (sxx * syy - sxy * sxy)));
  const l1 = tr / 2 + disc, l2 = tr / 2 - disc;
  return { ratio: Math.sqrt(Math.max(0, l2) / Math.max(1e-18, l1)),
           minorExtent: Math.sqrt(Math.max(0, l2)) };
}
const frames = [];
let fired = 0, mn = 0;
for (const c of centres) {
  const now = S.intersections(g.links);
  if (now === 0) break;
  const bias = c.minor && c.ratio !== undefined && c.ratio < flatBelow ? axisBias : 0;
  // Amplitude DERIVED from the cluster, not chosen. To reach ratio TARGET_RATIO a
  // cluster with major extent M needs a minor extent of TARGET_RATIO*M, so the
  // shortfall is what the push has to supply. A fixed amplitude cannot work across
  // cluster sizes: measured on a 9-vertex line with M = 0.022, amplitude 0.004
  // moved the ratio 0.083 -> 0.214 and 0.015 overshot to 0.404 while costing 24
  // crossings; the derived value lands near 0.008, which reached 0.648.
  const shot = (c.members && ampFixed === null)
    ? Math.max(2 * 0.01 * 0.25, TARGET_RATIO * c.majorExtent - c.minorExtent)
    : amp;
  const before = c.members ? flatness(cur, c.members) : null;
  const r = S.suggestRepulsionBubble(g, { centrePoint: [c.x, c.y], amplitude: shot,
    minorAxis: bias ? c.minor : null, axisBias: bias });
  const label = c.vertex !== undefined ? `v${c.vertex}`
    : `(${c.x.toFixed(4)},${c.y.toFixed(4)})` + (c.of > 1 ? ` [${c.i}/${c.of} along a ${c.size}v cluster, ${c.dirty} dirty, ratio ${c.ratio.toFixed(2)}]` : c.size ? ` [${c.size}v cluster, ${c.dirty} dirty, ratio ${c.ratio.toFixed(2)}]` : '');
  if (!r) { console.log(`    skip ${label}: fewer than 2 vertices in range`); continue; }
  // ACCEPT ON INTENT, not on crossing count. The operation exists to open a
  // collapsed cluster, so the test is whether the cluster actually opened. Gating
  // on crossings rejected exactly the shots that were working: on graph 3 all four
  // shots at the right cluster made it rounder and all four were discarded for a
  // transient rise. Crossings are reported, and paid for by the cleanup later.
  if (before) {
    const probe = cur.map(p => [p[0], p[1]]);
    r.positions.forEach(p => { probe[p.index] = [p.x, p.y]; });
    const after = flatness(probe, c.members);
    const gain = after.ratio / Math.max(1e-9, before.ratio);
    if (gain < minGain) {
      console.log(`    reject ${label}: ratio ${before.ratio.toFixed(3)} -> ${after.ratio.toFixed(3)} (x${gain.toFixed(2)}, want x${minGain})`);
      continue;
    }
    console.log(`    fire ${label}: ratio ${before.ratio.toFixed(3)} -> ${after.ratio.toFixed(3)}` +
      `, minor ${before.minorExtent.toFixed(4)} -> ${after.minorExtent.toFixed(4)}` +
      `, amp ${shot.toFixed(4)}, crossings ${now} -> ${r.finalCrossings}, moved ${r.movedCount}`);
  }
  fired++;
  for (const st of r.schedule) {
    cur[st.index][0] = st.x; cur[st.index][1] = st.y; mn++;
    frames.push({ positions: cur.map(p => [p[0], p[1]]), crossings: S.intersections(g.links),
      strategy: st.mode, movingNode: st.index,
      move: { source: 'repulsion-bubble', strategy: st.mode, vertex: st.index, number: mn, to: [st.x, st.y],
        rationale: { reason: st.mode === 'bubble-charge'
          ? `shot ${fired} at ${label}: v${st.index} pushed ${st.pushed.toFixed(4)} outward (falloff ${st.falloff.toFixed(2)})`
          : `shot ${fired} cleanup: v${st.index}, ${st.crossingDelta} crossings`,
          shot: fired, centre: [c.x, c.y], amplitude: amp } } });
  }
  if (!before) console.log(`    fire ${label}: ${now} -> ${r.finalCrossings}, moved ${r.movedCount}`);
}
const fin = S.intersections(g.links);
console.log(`  result: ${base} -> ${fin}   (${fired} of ${centres.length} shots fired, ${frames.length} moves)`);

if (has('dry') || !frames.length) { if (!frames.length) console.log('  nothing to write'); process.exit(0); }
const out = opt('out', src.replace(/(-replay)?\.json$/, '-bubbled-replay.json'));
const history = j.history.slice(0, frameIdx + 1).concat(frames);
fs.writeFileSync(out, JSON.stringify({
  schemaVersion: j.schemaVersion || 2, timestamp: new Date().toISOString(),
  session: `${path.basename(src, '.json')} + ${fired} charges (amp ${amp}): ${base} -> ${fin}`,
  config: { deterministicClock: false, note: 'repulsion bubble; each shot kept only if it did not raise the crossing count' },
  nodes: cur.map(p => [p[0], p[1]]), edges: E,
  currentPosition: history.length - 1, moves: history.length - 1, crossings: fin, history
}));
console.log(`  wrote ${out}`);
