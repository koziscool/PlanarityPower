// Shared harness. Reproduces benchmark-stage2.js's environment exactly:
//   - deterministic clock ON (else the ladder gets wall-clock budgets, which are
//     far more generous, and almost anything solves)
//   - Math.random re-seeded per trial (else the solver's random probes vary run
//     to run and a single run measures nothing)
// Both were omitted from an earlier version of this harness and both changed the
// answer. Validate any new harness against a benchmark seed before reading
// science off it.
const fs = require('fs');
const path = require('path');
const solver = require('./solver.js');
solver.setDeterministicClock(true);

function seededRandom(seed) {
  let state = seed >>> 0;
  return function() {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
function load(w) {
  const j = JSON.parse(fs.readFileSync(`/home/koz/Downloads/solver-graph-${w}-replay.json`, 'utf8'));
  const nodes = j.nodes.map(p => [p[0], p[1]]);
  return { nodes, links: j.edges.map(e => [nodes[e[0]], nodes[e[1]]]) };
}
// Run the full controller ladder to exhaustion. `trial` seeds Math.random.
function ladder(g, trial, extraState) {
  Math.random = seededRandom((trial ^ 0x9e3779b9) >>> 0);
  const st = Object.assign({}, extraState || {});
  let mv = 0;
  for (let s = 0; s < 8000 && mv < 900; s++) {
    const r = solver.solverStep(g, st);
    if (r.done) return { solved: true, moves: mv, crossings: 0 };
    if (r.stuck) break;
    if (r.move) mv++;
  }
  return { solved: false, moves: mv, crossings: solver.intersections(g.links) };
}
module.exports = { solver, seededRandom, load, ladder };
