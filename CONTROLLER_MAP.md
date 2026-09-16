# SolverController: what it actually does

`SolverController.prototype.step` (`solver.js:7930–8668`) decides every move. This
is a read of it as one piece — the strategy it implements, the state that drives
it, and the places where the logic is inconsistent rather than merely untuned.

Nothing here proposes a change. It is the map.

---

## The strategy in one sentence

**Try ordinary greedy descent; if it has nothing, walk down a list of increasingly
drastic structural interventions, each of which simulates its own outcome and only
commits when the simulation projects an improvement.**

That is a good design. Most of what follows is about where the implementation has
drifted from it.

---

## The ladder

One `step()` call returns at the first rung that produces a move. Rungs marked
**OFF** are disabled by default.

| # | rung | fires when | commits |
|---|---|---|---|
| 1 | `tryPendingStructural` | a structural plan has queued moves | next queued move |
| 2 | `tryPendingFinisher` | a finisher sequence is queued | next queued move |
| 3 | `tryAnchoredShakeup` **OFF** | stall ≥ 30, n ≥ 40 | explode-and-resolve burst |
| 4 | `tryCleanAnchorBreak` | stall ≥ 8 (or ≥ 22 w/ weak nucleus), n ≤ 200 | barrier transfer plan |
| 5 | `tryWideStage1` **OFF** | stall ≥ 8 | one wide-search greedy move |
| 6 | region-compaction | stall ≥ 40, or ≥ 15 when count ≤ 20; **n ≤ 60** | compaction schedule |
| 6a | dilation cascade **OFF** | `totalMoves % dilationInterval === 0`, displaced queue empty | ring-expansion plan |
| **7** | **`findAdaptiveMinimizeMove`** | **always** | **one greedy move** |
| **7′** | **displaced-centroid** **OFF** | `totalMoves % displacedInterval === 0`, or queue non-empty | **one near-free centroid pull** |
| 8 | contained-triangle | count ≤ 15 | interior solve plan |
| 9 | dominant-barrier | count ≤ 15 | component transfer plan |
| 10 | anchored-centroid | always | one weighted-centroid move |
| 11 | separating-triangle finisher | always (fn self-gates at 12) | component relocation |
| 12 | proven stage2 restart | count ≤ 15 | perturbation |
| 13 | region-extension | count ≤ 80, **n ≤ 60** | group translation |
| — | **`stuckCount++` — "Stage 1 is stuck"** | | |
| 14 | cascade trigger **OFF** | wasted-tail, count ≤ 80 | one move |
| 15 | anchor-break auto | wasted-tail, count ≤ 120, **once per solve** | barrier transfer |
| 16 | high-crossing stage1c | 50 < count ≤ 250, stall ≥ 20, nucleus < 0.25 | group reset |
| 17 | stage1c auto | **n ≤ 25**, count ≤ 60 | group reset |
| 18 | problem-child inversion | count ≤ 20 | **nothing — diagnostic only** |
| 19 | escape | always | one perturbation, ≤ +5 crossings |
| 20 | give up | `stuckCount > stuckLimit` | `{stuck: true}` |

**7′** is written above the `adaptive-minimize` call in the source, but it is not a
rung *above* 7 in the ladder's sense — it is a peer of descent, interleaved on a
clock. See below.

### The single most important structural fact

**Rungs 1–6 run before greedy descent.** On a stall the controller restructures
*without first re-probing whether a descent move exists*. Rung 5 (`tryWideStage1`)
is exactly the "look harder for a plain move before restructuring" step — and it is
**off by default**. So the case its own comment describes, "a move exists, greedy
just couldn't see it," is currently unhandled.

Rung 6 also carries a `timeBudgetMs: 600` search — the most expensive in the file —
and it runs *ahead of* the cheap descent probe. It is latched to once per crossing
minimum, so this is not per-step, but the ordering is cost-inverted.

### 6a and 7′ are different shapes, despite adjacent source lines

Both were added after this map was first written and both appear above the
`adaptive-minimize` call. That is where the resemblance ends, and the ladder
position of one of them is misleading.

| | 6a dilation (`:8878`) | 7′ displaced (`:8921`) |
|---|---|---|
| generator | `suggestDilationCascade` (`:7452`) | `findDisplacedVertexMove` (`:7125`) |
| criterion | local anisotropy — expand a flattened neighbourhood | displacement from the neighbour centroid |
| commits | `beginStructuralPlan`, drained later by rung 1 | `applyMove(..., {attachPlan: false})` |
| shape | **a structural plan**, like rungs 6/8/9 | **a single move**, like rung 7 |
| cost rule | projected by `stage1Rollout` before the plan starts | per-move cap, default ≤ +1 crossing, re-checked at play |
| trigger | `totalMoves % N` | `totalMoves % N` |
| default | off (interval 0) | off (interval 0) |

**6a is a genuine ladder rung.** It builds a protected plan ahead of descent, and
belongs with the 1–6 group.

**7′ is not.** It is a peer of descent that alternates with it on a clock: on a tick
it plays one queued move and returns, on every other step it falls through and rung
7 runs normally. It never restructures and never protects anything. Reading it as
"a rung tried before descent" gets the mental model backwards — it is the same kind
of move as descent, chosen by a different criterion.

That difference is the whole design. Its comment says why it is not a stall
fallback: 91% of 60v states above 150 crossings have a free move cutting a sore
thumb's incident dirty length by ≥15%, so a rung that fired only when descent was
exhausted would never see that band.

**Intent versus implementation for 6a.** The dilation cascade was conceived as a
*late-stage* counterweight — displacement moves all contract, and one class of
failure is a small crossing count in a drawing too tight to work in. As built it has
no stage gate of any kind: the trigger is `state.totalMoves % N`, and
`suggestDilationCascade` rejects only on `baseCrossings === 0`, so it fires at any
nonzero count including the earliest, loosest states. Its vertex selection is by
*local* anisotropy, which is a tightness signal but a local and stage-blind one. The
measured null for dilation is therefore a null for periodic global dilation; the
late-stage version described in the design has not been run.

---

## Two different clocks, easily confused

| | `movesSinceCrossingProgress` | `stuckCount` |
|---|---|---|
| incremented | every step, in `initializeStep`, unless a new best | only at rung 13½, when **no rung produced a move** |
| means | "how long since we beat our best crossing count" | "how many consecutive dead steps" |
| drives | every structural trigger (rungs 3,4,5,6,14,16) | the give-up test only |

A run can have a large `movesSinceCrossingProgress` and `stuckCount === 0`
indefinitely — moves are being made, they just aren't improving on the best. That
is the wasted tail.

**And `stuckLimit` (`:8661`) is what actually ends a run:**

```js
var stuckLimit = count <= 5 ? 500 : count <= 15 ? 200 : 50;
```

At 90v, failures report STUCK at 4–77 crossings. Above 15 crossings the solver
quits after 50 dead steps.

---

## Three incompatible retry policies for the same kind of decision

| idiom | resets when | used by |
|---|---|---|
| `*AttemptedAtCount !== count` | crossing count changes **at all**, up or down | contained-triangle, dominant-barrier, finisher, stage2-restart, region-extension, stage1c, problem-child |
| `*AttemptedAtBestCrossings !== bestCrossingCount` | only when a **new best** is set | compaction, clean-anchor-break, wideStage1, anchoredShakeup, cascade trigger, high-crossing stage1c |
| plain boolean, never reset | never | **anchor-break auto** (`:8379`) — one attempt per solve, ever |

These have very different consequences. The first re-fires freely as the count
oscillates. The second fires once per plateau. The third gives a whole strategy a
single shot per graph. There is no evident reason the three groups differ.

---

## Post-success bookkeeping is inconsistent

After committing a move, rungs clear different subsets of the same three fields.
Verified by reading every reset site in `step()`:

| rung | `stuckCount` | `recentAttempts` | `finisherAttemptedAtCount` |
|---|---|---|---|
| region-compaction (6) | — | — | — |
| adaptive-minimize (7) | ✓ | ✓ | ✓ |
| contained-triangle (8) | ✓ | ✓ | — |
| dominant-barrier (9) | ✓ | ✓ | — |
| anchored-centroid (10) | ✓ | — | ✓ |
| finisher (11) | ✓ | — | — |
| stage2-restart (12) | ✓ | — | — |
| region-extension (13) | ✓ | ✓ | ✓ |
| cascade trigger (14) | ✓ | ✓ | ✓ |
| high-crossing stage1c (16) | ✓ | ✓ | ✓ |
| stage1c auto (17) | ✓ | ✓ | ✓ |
| escape (19) | — | — | — |

`finisherAttemptedAtCount` is the finisher's once-per-count latch. Whether the
finisher gets to retry after a successful move therefore depends on *which rung*
produced that move — a coupling nobody would design on purpose. Region-compaction
clearing nothing means a successful compaction leaves `stuckCount` elevated.

---

## A dead branch: the `bad-nucleus` profile never runs

`tryCleanAnchorBreak` (`:7703–7733`) selects between two parameter profiles:

```js
if      (count <= 250 && stall >= 8)                       { 'standard' }
else if (n <= 200 && count <= 250 && stall >= 22 && weak)   { 'bad-nucleus' }
```

The second branch is **provably unreachable**. Reaching an `else if` requires the
first test to fail — `count > 250` *or* `stall < 8` — but the branch itself demands
`count <= 250` *and* `stall >= 22`. Both pairs contradict.

Confirmed at runtime: 2,245 steps across 6 solves at 60v, `standard` fired 1,067
times, `bad-nucleus` **0**.

So a whole tuned profile — its own 280 ms budget, a wider `barrierLimit` of 18,
more kept candidates, and a nucleus-fraction test to trigger it — was written and
has never executed. The intent is clear and reasonable ("when there is almost no
clean nucleus, search harder for a barrier break") and is currently unimplemented
in effect. Making it live is a one-line reorder: test the specific case first.
That is a behaviour change and wants the benchmark, not just the fix.

Note also that the `n <= 200` in that branch is redundant regardless — the guard at
`:7697` already returned for `n > 200`.

---

## A second dead branch: `enableWideList` has no caller

`findAdaptiveMinimizeMove` contains a whole second candidate pass (`:7003`), gated
on `options.enableWideList`, which **defaults to false and is never set by anything**
— not by the ladder, not by `tryWideStage1`, not by any test or UI. Confirmed by
grep: `enableWideList` appears only at its own two definition lines.

What it would do: re-rank the dirty vertices by `crossings ×
clamp(lengthPressure,0.5,4) / sqrt(degree)` — a long-incident-edge weighting rather
than pure crossing involvement — take the top `wideListLimit` (12), and probe them
under the `adaptive-long-` prefix. Its own gate is `graph.nodes.length >=
wideListMinVertices`, **default 70**, so it was written specifically for the sizes
that now fail, and has never executed.

Note this is distinct from rung 5 `tryWideStage1`, which is a different mechanism
(same generator, wider options) and is off by a different switch.

---

## Six different stall thresholds

`8` (clean-anchor-break, wideStage1) · `15` (compaction when count ≤ 20) ·
`20` (wasted-tail detection, high-crossing stage1c) · `22` (clean-anchor-break,
weak-nucleus profile) · `30` (anchored shakeup; also the wasted-tail fallback) ·
`40` (compaction).

All measure the same quantity, `movesSinceCrossingProgress`.

---

## How uphill moves are licensed

Worth stating because it is the controller's real invention. Rungs 6, 8, 9, 12, 13,
15, 16, 17 all permit crossings to *rise*. Each does it the same way:

1. run a bounded, time-budgeted search;
2. simulate the full move sequence plus a cleanup rollout;
3. commit **only** if the projection shows improvement;
4. commit via `beginStructuralPlan` with `protectedVertices` and a `maxSteps`
   budget, so rung 1 drains the sequence and Stage 1 cannot dismantle the
   intermediate geometry mid-flight.

`updateStructuralPlan` (`:4666`) retires a plan on its completion condition or marks
it failed at `maxSteps`. This is why a lone uphill move does not work here without
that scaffolding: nothing else protects the result.

---

## The main stratagem: how clean-anchor-break actually works

Rung 4 is the workhorse structural move — 1,067 invocations across 6 solves at 60v,
against `dominant-barrier` (rung 9) which is capped at `count <= 15`. Worth writing
down because it exists nowhere else.

**The idea:** an edge is acting as a wall; the vertices on one side that are causing
the crossings belong on the other side; move that connected group across in order,
then patch locally.

1. **Rank barriers** by how many crossings each edge participates in, take the top
   `barrierLimit` (14). No threshold — contrast `suggestDominantBarrierTransfer`,
   which filters to edges carrying ≥50% of all crossings and takes 3.
2. **Seeds** = endpoints of the edges crossing that barrier, on the chosen side.
3. **Grow a component** by BFS through neighbours, staying on that side, capped at
   `componentLimit` (40).
4. **Require a clean anchor break inside it** —
   `clean = incidentCrossings === 0 && oppositeSideNeighbours === 0`. A vertex with
   no crossings and no edges reaching across the wall: a place the chain can stop
   without dragging anything behind it. No such vertex → reject.
5. **Unroll the transfer.** Sort by distance from the barrier, closest first. Each
   vertex targets the centroid of its neighbours that are barrier endpoints or
   already on the target side, nudged `margin` (0.005) past the line. It mutates a
   simulation as it goes, so each vertex sees the already-moved ones as anchors.
6. **Simulate and repair** — apply positions one at a time tracking peak crossings,
   then up to `cleanupSteps` (24) local repairs, barrier endpoints excluded.
7. **Accept** only on `finalCrossings < baseCrossings`; the controller additionally
   demands `finalDamage === 0`.

### Where the content lives — measured

6 solves at 60v: 28 searches ran, 12 produced an accepted plan (43%), **428
candidates were fully simulated and 332 rejected**:

| rejection | count |
|---|---|
| `no-final-improvement` (simulate-then-commit) | 192 |
| `no-clean-anchor-break` (the topological test) | 75 |
| `component-limit` | 65 |

The dirtiest-first ranking is a deliberately loose **generator** whose only job is
not to miss the real barrier; four out of five candidates then die at the
structural gates. Cheap generation plus strict verification — the same shape as
Lin–Kernighan, which `NOTES.md` already reaches for as the analogy.

Worth holding onto alongside the fact that **triangle triage had an *exact*
trigger** (separating triangles are precisely detectable) **and still failed**,
because its policy was diffuse. Barrier edge has a crude trigger and works, because
its policy is determinate. The scarce half is the policy, and that is where this
stratagem's content sits.

The unspent upside is the trigger: "which edge is the wall" is decided by crossing
count alone. Length and topology never enter, though a wall is a thing that *spans
and separates*. That is the one place a length-aware measure would act as a
selector rather than a descent objective — see `ALGO_ARCHIVE.md` for why the
descent use failed.

---

## Who actually does the work

Strategy share of committed moves, 4 graphs each, fixed clock:

| strategy family | 60v | 90v |
|---|---|---|
| barrier-edge (`stage2-anchor-break-barrier-transfer`) | **36.3%** | 7.5% |
| adaptive descent (`adaptive-*`) | 43% | **64.5%** |
| `anchored-centroid` | 13.2% | 20.8% |
| region-compaction | 2.3% | **0%** (node gate 60) |
| escape churn | 3.1% | 6.8% |

**Two families are ~92% of all moves at both sizes.** Everything else is a rounding
error by volume — which does not make it unimportant, see below.

Re-measured at 90v on the full benchmark protocol — 20 puzzles × 6 seeds = 120
graphs, deterministic clock, harness validated by reproducing the recorded 13/120
baseline and its per-seed `[0 2 0 3 5 3]`. Share of ~38,000 committed moves:

| strategy | baseline | `DISPLACED_INTERVAL=3 DISPLACED_BATCH=1` |
|---|---|---|
| `anchored-centroid` | 28.6% | 20.7% |
| `adaptive-*` (all) | 57.6% | 47.3% |
| `displaced-centroid` | — | 16.9% |
| barrier transfer | 9.1% | 10.7% |
| escape (`escape-*`) | 4.1% | 3.9% |
| `stage1c-reset` | 0.1% | 0.1% |
| contained-triangle | 0.06% | 0.07% |
| dominant-barrier | 0.02% | 0.03% |
| finisher | 0.3% | 0.3% |

The displaced rung takes 16.9% of all moves at interval 3 and displaces descent
roughly one-for-one; barrier transfer is unchanged.

### The closers are <1% of moves and decide 43% of solves

`suggestContainedTriangleSolve` and `suggestDominantBarrierTransfer` set
`accepted: finalCrossings === 0`. They never commit on *improvement*, only on a
projected **complete solve**. They are closers, not improvers.

20 graphs per size:

| | 60v | 90v |
|---|---|---|
| solved | 14/20 | 1/20 |
| **solves finishing within 25 moves of a closer** | **6 of 14 (43%)** | 1 of 1 |
| closer moves | 67 (~0.9% of all moves) | 12 |

So the division of labour is: **barrier-edge and centroid get from ~3,000
crossings to ~15; the closers convert ~15 to 0.**

And that locates the 90v problem exactly. The closers are gated at `count <= 12-15`.
At 90v the bulk phase stalls at 150-240 crossings, so **a qualifying state never
arrives** — they are not failing, they are never asked. The 90v wall is entirely in
the bulk phase, which is barrier-edge and centroid.

---

## The transfer collapses component vertices onto one point

**Open bug, not fixed.** `stage2-anchor-break-barrier-transfer` — the workhorse rung,
36% of moves at 60v and ~10% at 90v — routinely places several component vertices at
*bit-identical* coordinates.

### Mechanism

`anchorBreakTransferPositions` (`:2572`) places each component vertex at the centroid
of its neighbours **already on the target side**:

```js
if (points.length === 0) points.push(simBarrier[0], simBarrier[1]);
var target = centroid(points);            // -> the barrier midpoint
...
target = [target[0] + normal[0]*needed, target[1] + normal[1]*needed];
```

The first vertex moved has no target-side neighbours, so it falls back to the barrier
endpoints and lands at the midpoint pushed out by `margin`. Then it cascades: the next
chain member *is* adjacent to the one just placed, so its target-side neighbour set is
that single vertex, its centroid is that same point, its `signedDistance` already equals
`margin`, `needed` is 0, and it gets no push. Every subsequent member of a connected
chain lands on the identical point.

Nothing catches it, because `takePendingStructuralMove` (`:4769`, the rung-1 drain)
applies `position.x, position.y` verbatim. **Structural plans are the only move path in
the file that never calls `isTooClose`.**

### Measured

Replays in `~/Downloads`, final position:

| replay | final crossings | distinct positions | pairs under MIN_NODE_DIST |
|---|---|---|---|
| 14 (90v) | 310 | 90/90 | 6 |
| 54 | 178 | 80/80 | 0 |
| 30 | 6 | 66/80 | 30 |
| 18 | 6 | 56/80 | 124 |
| 2 | 2 | 65/80 | 90 |
| 214 | 2 | 70/80 | 61 |
| 66 | 0 | 70/80 | 36 |
| 50 | 0 | 71/80 | 111 |

Attribution is total: in graphs 18 and 30, **every** vertex lost to coincidence traces
to `stage2-anchor-break-barrier-transfer` (27 and 14 respectively). The only two clean
replays are exactly the two where transfers never ran — graph 54 made zero transfers in
its entire run, graph 14 never descended far enough to trigger one.

Under the benchmark protocol (deterministic clock on, 20 puzzles, seed 12345):

| | runs ending degenerate | mean vertices collapsed | of those, solved |
|---|---|---|---|
| 90v | 11/20 (55%) | 8.6 | 1 of 11 |
| 60v | **16/20 (80%)** | 7.1 | **12 of 16** |

### What it does and does not break

**It does not make the crossing count lie.** Jittering the coincident vertices of the
solved graph-50 position apart by up to 5e-3 leaves it at 0 crossings across every
trial. The topology is genuinely planar; the drawing is degenerate.

**It does not prevent solving.** 12 of 16 affected 60v runs solved. Whatever else this
is, it is not simply fatal — and it may be load-bearing, since collapsing a chain to a
point trivially removes the crossings among its members.

**What it corrupts is every geometric heuristic's input.** A stack of 8 drags the
neighbour centroid of anything adjacent to it, reads as maximally collapsed to
`medianLocalAnisotropy`, contributes zero-length edges to `dirtyEdgeStats`, and wrecks
the nearest-neighbour spacing that `suggestDilationCascade` uses as its amplitude scale.
The comments at `:7258` and `:7284` already record the symptom — "below MIN_NODE_DIST, so
isTooClose was refusing most candidate positions" — without tracing the cause.

**And it corrupts the view.** Eight vertices render as one dot, so `interactive.html` —
the lead human-in-the-loop workflow, and the project's whole legibility premise — has
been showing a picture that omits most of the vertices in the worst region.

### Consequence for prior work

Replays 18 and 30, the two "stuck at 6 crossings in a drawing too tight to work in"
positions that motivated **both** the dilation cascade and the repulsion bubble, have 24
and 14 vertices collapsed by this. That tightness was not a property of hard instances.
Both strategies were built against an artifact and both measured as nulls.

### Fix sketch, not applied

Give the fallback a per-vertex target rather than the shared midpoint — spread along the
barrier, or offset by each vertex's own position — and have `takePendingStructuralMove`
reject or nudge a scheduled position violating `MIN_NODE_DIST`. Re-run the 6-seed arms
after: the transfer is 36% of moves at 60v, so the change is not cosmetic, and it could
move solve rate in either direction.

---

## The component BFS floods a whole side

`sameSideSeedComponentsFromSeeds` has exactly two stopping conditions: the neighbour
is on the wrong side of the barrier's infinite *line*, or `component.length > limit`.
It never consults anchors. `cleanAnchorBreaksForBarrier` runs two lines earlier in
the same pass and computes `oppositeSideNeighbours` per vertex — the BFS
independently rediscovers those same edges and discards them.

Measured, uncapped component sizes (top 6 barriers, both sides, near-endgame states):

```
n=60:  8, 23, 25, 28, 28, 33, 35, 36                    [cap is 40]
n=90:  1, 1, 1, 5, 22, 31, 57, 66, 82, 83, 84, 87
```

A component of 35 in a 60-vertex graph is over half the graph; 87 of 90 is nearly
all of it. The BFS is not finding a component, it is partitioning the graph by the
barrier line and taking one side.

**So `componentLimit: 40` is not an anchor detector. It is a threshold that happens
to mean "one whole side of a 60-vertex graph."** Read correctly, barrier-edge is
*"if this edge splits the graph and the smaller half fits under 40, move that
half."* At 60v every half fits; at 90v none does. That is the whole size story.

Consequence, measured: component-limit goes from 17% of rejections at 60v to **36%
at 90v**, while acceptance falls 71% → 29% and candidates tested nearly halves —
because these are rejected *before* simulation, burning barrier slots for nothing.

### Two predicates were tested as cheap pre-filters. Both failed.

Against 40 snapshots at 60v, cross-tabulated with what the simulation decided:

| outcome | count | nucleusAnchored | tethered |
|---|---|---|---|
| ACCEPTED | 71 | 44% | 83% |
| rejected: no-final-improvement | 336 | 62% | 90% |
| rejected: component-limit | 66 | 92% | 82% |

- **`tethered`** (a far-side neighbour whose edge reaches *around* the barrier
  rather than crossing it) was **conceptually wrong**, not merely weak. Moving the
  component *toward* a far-side neighbour shortens that edge — it is an attraction,
  not an anchor. It fires on 83% of moves that work.
- **`nucleusAnchored`** (the component contains a largest-clean-region vertex) has
  real but blunt signal: 44% vs 62%. Gating on it rejects nearly half the good moves.

Do not re-propose either as a uniform gate. The likely reason `nucleusAnchored` is
blunt is that it is a *stage-specific* idea applied uniformly — see below.

---

## The regime metrics are computed every move and read by nothing

`computeRegimeMetrics` is called only by `solver.html`, `interactive.html` (display)
and `benchmark-stage2.js` (failure logging). **`solver.js` never calls it.**
`nucleusFraction`, `crossingLoad`, `nucleusGrowth`, `boundaryConcentration` are all
produced and consumed by nothing that decides anything — despite `METRICS.md` §5
saying they exist "so the algo can read it next step."

The unreachable `bad-nucleus` profile is the same intent a second time: a
regime-dependent parameter set that a branch-ordering bug kept from ever firing.

**This is probably where the next real gains are.** There is no universal right
value for `componentLimit`, because what counts as a good moving component depends
on lifecycle stage:

- **bulk reduction** (high crossings, no nucleus) — nothing to protect, so moving a
  whole side is fine and probably right. Large limit.
- **nucleus building** — there is now structure worth not destroying; the component
  must not swallow it.
- **endgame** — local components only; a whole-side move wrecks a near-correct drawing.

One constant cannot serve all three, which is why 40 looks arbitrary. It is a
compromise across stages that also happens to encode a graph size.

---

## Throttling: the time budgets do not bind headless

Every structural search takes a `timeBudgetMs` (600 compaction, 250 anchor-break,
140 contained-triangle, …). Under `--deterministic-clock` these are **inert**.

`now()` advances the logical clock by `stepMs` (default 1) **per call**, so
`timeBudgetMs` is really a *call count*. And `now()` is polled only at loop
boundaries — per barrier, per side, per component — never inside
`simulateAnchorBreakTransfer`, where the time actually goes.

Measured, one anchor-break search at n=60:

```
logical-ms used:  88 / 250 budget   timedOut = false
REAL wall-ms:    765
```

It spends 88 of its 250 and runs to completion. In real time it took 765 ms — under
wall-clock it would have been cut off about a third of the way in.

**This makes the two regimes differ in kind, not degree.** Headless, the barrier
search is broad: all 14 candidate walls, every component, full simulation. In
`solver.html` it is narrow — truncated at the tail, so only the very dirtiest few
edges are ever considered, and `barrierLimit: 14` behaves more like 4 or 5. That is
a concrete mechanism for "solver.html stalls faster and solves less" (~56–58% vs
70.8% at 60v), rather than a vague budget difference.

### Consequences

- **Tuning any `timeBudgetMs` against the headless benchmark is meaningless.** They
  are inert there and load-bearing in the browser.
- **`n <= 200` is not redundant with the inner limits.** `barrierLimit` and
  `componentLimit` bound the *number* of candidates; they do not bound *cost per
  candidate*, which is O(E²) and rising:

  | n | E | one `intersections()` | vs n=60 |
  |---|---|---|---|
  | 60 | 169 | 0.25 ms | 1.0× |
  | 100 | 287 | 0.72 ms | 2.9× |
  | 200 | 584 | 3.00 ms | 12.0× |
  | 400 | 1183 | 13.00 ms | 52.0× |

  Clean quadratic, and that is only the floor — the repair loop calls
  `intersections()` per position and `getCrossingCounts` (O(E²·n)) per repair step.

- **So removing `n <= 200` for arbitrary-scale graphs has a prerequisite.** The only
  scale-invariant throttle is a time budget: "spend at most X" works at any n where
  "inspect 14 barriers" does not. Order: (1) make `timeBudgetMs` bind — clock
  granularity via `stepMs`, *and* poll `now()` inside the simulation rather than only
  at loop boundaries; (2) then delete `n <= 200`, so the function degrades
  gracefully instead of switching off; (3) separately reduce per-candidate cost by
  using the incremental `countEdgeCrossings` path that already exists.

Step (1) is the same knob as the `solver.html` regime proxy — fixing it yields both
a throttle that scales and a headless benchmark that resembles what is actually
watched.

---

## The uphill inventory at 90v

Rungs 6, 8, 9, 12, 13, 15, 16, 17 all license crossings to rise (see *How uphill
moves are licensed*). Most of them cannot fire at 90v on a plateau, and the reasons
are gates rather than failures:

| rung | gate | at 90v, ~136 crossings |
|---|---|---|
| 6 region-compaction | `n <= 60` (`:8801`) | off by size |
| 13 region-extension | `n <= 60` (`:9190`) | off by size |
| 17 stage1c auto | `n <= 25` (`:9451`) | off by size |
| 8 contained-triangle | `count <= 15` | dead |
| 9 dominant-barrier | `count <= 15` | dead |
| 12 stage2 restart | `count <= 15` | dead |
| 15 anchor-break auto | `count <= 120`, once per solve ever | dead |
| 16 high-crossing stage1c | 50 < count ≤ 250, stall ≥ 20, nucleus < 0.25 | live, 0.1% of moves |
| 4 clean-anchor-break | `count <= 250`, `n <= 200` | live, ~10% of moves |
| 19 escape | `improvement >= -5` | live, ~4% of moves |

So on a 90v plateau the entire uphill capacity is **barrier transfer plus a ±5
escape**. The escape allowance (`:6631`) is an absolute constant: 3% of the count at
178 crossings, 25% at 20. It does not scale with `n` or with the crossing count.

`solver-graph-54-replay.json` is the pure case — an 80v run that descends 5985 → 178
and then thrashes 178↔181 for its last 15 moves, with **zero barrier transfers in
the entire run**. Its whole uphill budget was the ±5 escape.

Failure location, same 120-graph protocol:

| failure minimum crossings | baseline | + displaced |
|---|---|---|
| 1–5 | 3 | 0 |
| 6–12 | 4 | 4 |
| 13–30 | 6 | 9 |
| 31–80 | 15 | 14 |
| **81+** | **79** | **74** |

Median minimum for a failing run is 166 (baseline) / 136 (displaced), against
~7,100 initial crossings at this size — i.e. failures complete ~98% of the descent
and then plateau. Every failure stops as `stuck`, none at the 900-move cap. This corroborates
the closer analysis above on a larger sample: the 90v wall is in the bulk phase, and
the late-stage "tight endgame" case is ~3% of failures.

---

## Stage 1 candidate coverage is 18 of ~73

`findAdaptiveMinimizeMove` ranks only vertices with a nonzero incident crossing count
and keeps `mainListLimit` of them — **default 18** (`:6932`). On a plateau almost
every vertex is dirty (73 of 80 in the position below), so ~75% of live candidates
are never probed. Excluding *clean* vertices is sound — moving a vertex can only
change the geometry of its own incident edges — but the cap is not about that.

Measured on the terminal position of `solver-graph-54-replay.json` (80v, 178
crossings, 73 dirty vertices), where the default finds no move at all:

| candidate set | result |
|---|---|
| top-18 vertices, ~9 local targets (**the default**) | 178, no move |
| top-18 vertices, 144 global grid targets | 178, no move |
| **all 73 dirty vertices, ~9 local targets** | **178 → 133 in 19 moves** |
| all 73 dirty vertices, 144 global grid targets | 178 → 169 in 6 moves |

**Coverage is the binding constraint at a plateau; reach is not.** The six vertices
carrying that descent rank 25th, 31st, 35th, 61st, 25th and 53rd of 73 by the main
list's score, and 22nd, 24th, 33rd, 61st, 17th and 46th by the dead wide-list's
`lengthScore`. Neither ranking surfaces them — both weight crossing involvement, and
the available descent sits mid-pack. The moves themselves are long-range (0.12–0.27
in the unit square), well outside `tryWideStage1`'s local radii of 0.04/0.08.

This predicts, and the benchmark confirms, that rung 5 is a null: `ENABLE_WIDE_STAGE1=1`
on top of the displaced config scores 19/120 `[2 4 2 2 5 4]` against the same config's
19/120 `[4 4 5 2 2 2]` — paired difference 0. It raises the list 18 → 25 and adds
probe reach, which is the axis that does not matter. It is also latched once per
crossing minimum, while the descent above needed six consecutive moves.

`state.adaptiveMainListLimit` (`:6932`, env `ADAPTIVE_MAIN_LIST`) exists to measure
this; default 18 is unchanged. Raising it does **not** buy solves — 18/120 with every
dirty vertex, 17/120 at 40, both null against 19/120 — but it does descend deeper:
median failure minimum 136 → 93, paired mean −29.7 ± 11.1 across the 120 identical
graphs. More search on the crossing landscape reaches a better position and converts
none of it.

---

## Currently inert

- **Off by default:** anchored shakeup (3), wide Stage 1 (5), cascade trigger (14),
  the dilation rung (6a), and the displaced-centroid peer (7′).
- **Unreachable / no caller:** the `bad-nucleus` profile in `tryCleanAnchorBreak`,
  and `enableWideList` inside `findAdaptiveMinimizeMove` — both above.
- **Diagnostic only:** problem-child inversion (18) runs a 140 ms search at
  count ≤ 20 every time the count changes, stores the report on `state`, and
  **discards it**. Pure cost in headless runs.
- Sixteen `find*`/`suggest*` functions have no caller at all — see `SOLVER_AUDIT.md` §1.

So on a default headless run, the live ladder is: pending plans → clean-anchor-break
→ compaction → **descent** → contained-triangle → barrier → anchored-centroid →
finisher → stage2-restart → region-extension → anchor-break-once → stage1c ×2 →
escape.

---

## What this suggests, without recommending anything

The design intent is sound and the mechanism for safe uphill moves is genuinely
good. What has drifted:

- the controller does not consistently own applicability (see `SOLVER_AUDIT.md` §2
  on gates duplicated between rung and function);
- retry policy, bookkeeping, and stall thresholds were each chosen locally;
- the ordering is cost-inverted at rung 6. The one rung meant to re-probe descent
  before restructuring (5) is disabled — and switching it on is measurably a null,
  because it widens probe reach rather than candidate coverage;
- the give-up rule (`stuckLimit`) has never been tuned at the sizes now of
  interest, and is what ends 90v runs.

Each of those is separately measurable against `BENCHMARK_METHODOLOGY.md`.
