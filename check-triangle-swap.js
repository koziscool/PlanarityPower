// Verify the separating-triangle corner-swap transform: fix one corner of a
// separating triangle, swap the other two via the unique affine map that
// does so, and carry the triangle's interior along with the same map.
//
// The map preserves which line segments cross which (it's affine), so the
// interior's own crossing count is provably unchanged by construction -- if
// it was clean before the swap, it's clean after, just mirrored. That
// guarantee is what makes an otherwise-uncommittable move committable: greedy
// descent won't walk a corner toward where it needs to go if the direct path
// drags its interior-facing edges across the rest of the interior first.
//
// This script checks that guarantee, and the actual crossing-reduction
// payoff, against a specific hand-played position. Point CONFIG at a
// different replay/move/triangle to check a different case.
//
// See ALGO_ARCHIVE.md, "8. Separating-triangle corner swap" for the case this
// was built against and what it found:
//   node check-triangle-swap.js
const fs = require('fs');
const solver = require('./solver.js');

const CONFIG = {
  replayPath: process.env.REPLAY || '/home/koz/Downloads/solver-graph-11-replay.json',
  move: Number(process.env.MOVE) || 302,
  fixedIndex: Number(process.env.FIXED) || 2,   // A: stays put
  swapA: Number(process.env.SWAP_A) || 32,      // B: swaps with C
  swapB: Number(process.env.SWAP_B) || 34,      // C: swaps with B
  interior: (process.env.INTERIOR || '5,9,16,19,49,54').split(',').map(Number)
};

const data = JSON.parse(fs.readFileSync(CONFIG.replayPath));
const h = data.history;
const startPositions = h[CONFIG.move].positions;
const nodes = startPositions.map(p => [p[0], p[1]]);
const edges = data.edges;

function makeGraph(nodeArr) {
  return { nodes: nodeArr, links: edges.map(([a, b]) => [nodeArr[a], nodeArr[b]]) };
}

const before = makeGraph(nodes.map(p => [p[0], p[1]]));
console.log('crossings before:', solver.intersections(before.links));

const A_IDX = CONFIG.fixedIndex, B_IDX = CONFIG.swapA, C_IDX = CONFIG.swapB;
const INTERIOR = CONFIG.interior;
const CLOSED_SYSTEM = [A_IDX, B_IDX, C_IDX, ...INTERIOR];

const A = nodes[A_IDX], B = nodes[B_IDX], C = nodes[C_IDX];
const u = [B[0] - A[0], B[1] - A[1]];
const v = [C[0] - A[0], C[1] - A[1]];
const det = u[0] * v[1] - u[1] * v[0];
if (Math.abs(det) < 1e-9) throw new Error('A, B, C nearly collinear -- transform undefined');

// Solve M*u = v, M*v = u for the unique 2x2 linear map M (in the basis {u,v},
// M is the swap [[0,1],[1,0]]; convert back to standard coordinates).
// U = [u v] (columns), M = U * S * U^-1, S = [[0,1],[1,0]].
function invert2x2([[a, b], [c, d]]) {
  const det = a * d - b * c;
  return [[d / det, -b / det], [-c / det, a / det]];
}
function matMul(P, Q) {
  return [
    [P[0][0]*Q[0][0] + P[0][1]*Q[1][0], P[0][0]*Q[0][1] + P[0][1]*Q[1][1]],
    [P[1][0]*Q[0][0] + P[1][1]*Q[1][0], P[1][0]*Q[0][1] + P[1][1]*Q[1][1]]
  ];
}
const U = [[u[0], v[0]], [u[1], v[1]]];
const S = [[0, 1], [1, 0]];
const Uinv = invert2x2(U);
const M = matMul(matMul(U, S), Uinv);

function applyM(vec) {
  return [M[0][0]*vec[0] + M[0][1]*vec[1], M[1][0]*vec[0] + M[1][1]*vec[1]];
}

// Sanity check: M*u should equal v, M*v should equal u.
const checkV = applyM(u), checkU = applyM(v);
console.log('sanity: M*u =', checkV, 'expected v =', v);
console.log('sanity: M*v =', checkU, 'expected u =', u);

function T(pointIdx) {
  const P = nodes[pointIdx];
  const rel = [P[0] - A[0], P[1] - A[1]];
  const mapped = applyM(rel);
  return [A[0] + mapped[0], A[1] + mapped[1]];
}

const after = nodes.map(p => [p[0], p[1]]);
[B_IDX, C_IDX, ...INTERIOR].forEach(idx => {
  after[idx] = T(idx);
});

const afterGraph = makeGraph(after);
console.log('crossings after (whole graph):', solver.intersections(afterGraph.links));

// Closed-system-only crossing count, before and after: edges where BOTH
// endpoints are in {A,B,C} u INTERIOR. Should be identical (the guarantee).
function closedSystemCrossings(nodeArr) {
  const closedEdges = edges.filter(([a, b]) =>
    CLOSED_SYSTEM.includes(a) && CLOSED_SYSTEM.includes(b));
  const links = closedEdges.map(([a, b]) => [nodeArr[a], nodeArr[b]]);
  let count = 0;
  for (let i = 0; i < links.length; i++) {
    for (let j = i + 1; j < links.length; j++) {
      const [ea, eb] = [closedEdges[i], closedEdges[j]];
      if (ea[0]===eb[0]||ea[0]===eb[1]||ea[1]===eb[0]||ea[1]===eb[1]) continue;
      if (solver.intersect(links[i], links[j])) count++;
    }
  }
  return count;
}
console.log('closed-system crossings before:', closedSystemCrossings(nodes));
console.log('closed-system crossings after:', closedSystemCrossings(after));

console.log(`new position of ${B_IDX}:`, after[B_IDX], '(was', nodes[B_IDX], ')');
console.log(`new position of ${C_IDX}:`, after[C_IDX], '(was', nodes[C_IDX], ')');

// Hand off to the existing solver from this position and see how fast it solves.
solver.setDeterministicClock(true);
const state = {};
let moves = 0, done = false, stuck = false;
const runGraph = makeGraph(after.map(p => [p[0], p[1]]));
while (moves < 200) {
  const result = solver.solverStep(runGraph, state);
  if (result.done) { done = true; break; }
  if (result.stuck) { stuck = true; break; }
  if (!result.move) continue;
  moves++;
}
console.log('handoff to existing solver:', done ? `SOLVED in ${moves} moves` :
  stuck ? `STUCK after ${moves} moves` : `move cap after ${moves}`);
