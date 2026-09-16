# Testing queue — state as of 2026-09-16

What is measured, what is not, and what to run next. Written so a fresh session can
execute rather than re-derive.

## The rule that governs everything below

**A harness that has not reproduced a benchmark number produces no evidence.**

This was violated twice in one session and invalidated most of a day's conclusions.
Use `trace-harness.js`, which does both of the things that were missed:

- `solver.setDeterministicClock(true)` — without it the ladder runs on wall-clock
  search budgets, which are far more generous than the metered ones. Everything
  solves, every arm saturates, and differences vanish.
- `Math.random = seededRandom(...)` — `benchmark-stage2.js:521` re-seeds after graph
  generation. Without it, identical code on an identical graph disagrees run to run.

**Corollary — do not use single positions as test cases.** The two 80v positions in
`~/Downloads/solver-graph-{18,30}-replay.json` were treated as stuck states. Over 25
seeds from the *untouched* position they solve 14/25 and 10/25. Any experiment of the
form "apply X to this position, it solved" is reporting a coin flip.

## Verified results

### Anchored shakeup — the session's real finding

Pre-existing rung at `solver.js:8547`, gated behind `state.enableAnchoredShakeup !==
true`, i.e. **off by default**. Stall-triggered explode-and-re-solve.

| 90v, six seeds | solved | per seed |
|---|---|---|
| baseline | 13/120 | `[0 2 0 3 5 3]` |
| `ENABLE_ANCHORED_SHAKEUP=1` | 22/120 | `[5 3 2 4 3 5]` |
| **shakeup + `DISPLACED_INTERVAL=3 DISPLACED_BATCH=1`** | **32/120** | `[7 6 5 9 2 3]` |

Baseline reproduces the previously recorded 13/120 exactly, which is the harness
validating itself.

**2.5x baseline, and neither half is new code** — the displaced rung landed earlier
this session (`090a5fb`), the shakeup rung has been in the tree all along, switched
off. They compose: shakeup alone +9, displaced alone +6 (measured earlier at
19/120), both +19.

Seed 4 is the exception in every arm — 5 baseline, 3 with shakeup, 2 with both. Worth
looking at directly rather than averaging away.

Next: tune `anchoredShakeupStall` (default 30) and `anchoredShakeupMinNodes` (default
40), and measure at 60v against the 72.5% baseline.

### Repulsion bubble — rejected, do not revive as-is

`suggestRepulsionBubble` (`solver.js:7307`). Against matched random jitter, 25 seeds:

| graph 30 | solved |
|---|---|
| untouched | 10/25 |
| bubble | 23/25 |
| random jitter, same vertices, same magnitude | **25/25** |
| random jitter, *random* vertices elsewhere | **25/25** |

Graph 18: 14 / 15 / 13 / 13 — nothing distinguishable.

The bubble helps, and so does noise of the same size applied anywhere. Neither the
radial structure nor the seeding at the crossings survives contact with the control.
Kept in the tree because the density derivation is sound and reusable, but it is a
perturbation dressed as geometry. **Any future perturbation strategy must be measured
against matched random jitter, or it is not measured.**

### Post-barrier room — cannot work at 90v, two compounding reasons

`state.postBarrierRoom`, rung at `solver.js:8703`. Fires 0 times in 20 puzzles.

1. **Under one opportunity per graph.** Three distinct `anchor-break-barrier-transfer`
   *plans* across five 90v graphs. The 352 transfer *moves* the strategy counter shows
   are moves within a plan; the rung keys on plan id, so "once per completed transfer"
   is in practice at most once per graph.
2. **The cascade declines all of them.** `suggestDilationCascade` returned null on
   3 of 3 attempts at the post-barrier seed group.

That second point is the informative one: the post-barrier region is the *best* case
for a dilation cascade — collapsed by construction, membership known exactly, no
search needed — and it still declines. Fix the cascade's accept criterion before
touching this rung again.

### Dilation cascade at its own interval — modest positive, keep

Unlike the post-barrier seeding, it fires and it helps. Six seeds, 90v:

| arm | solved | per seed |
|---|---|---|
| baseline | 13/120 | `[0 2 0 3 5 3]` |
| `DILATION_INTERVAL=20` | **19/120** | `[2 4 0 5 3 5]` |

Same magnitude as the displaced rung alone (19/120). Note it is *not* uniformly
better — seed 12345 drops 5→2 relative to shakeup, and seed 2 stays at 0 — so it is
a different set of graphs being unlocked, which is the argument for combining it
rather than choosing between.

The interval matters enormously. Single seed (12345), where baseline solves 0/20:

| arm | solved | cascade moves | barrier transfers |
|---|---|---|---|
| baseline | 0/20 | 0 | 352 |
| `DILATION_INTERVAL=20` | 2/20 | 4,696 | 688 |
| `DILATION_INTERVAL=5` | 0/20 | 16,402 | **0** |

**Read the last column.** At `iv=5` the cascade drives barrier transfers to zero — it
consumes the budget the working strategies need. This is the partial-metering lesson
again: an unproductive strategy does not merely fail to help, it crowds out. Any
interval tuning must watch what it displaces, not just its own solve count.

### The reference configuration must include known wins

**A proven-positive strategy belongs in the baseline.** Measuring a new strategy
against a solver that is missing one is measuring it as a *substitute* rather than
an addition, and the two give opposite answers. This was got wrong once and inverted
a conclusion:

| 90v, six seeds | displaced **off** | displaced **on** |
|---|---|---|
| nothing | 13/120 | 19/120 |
| dilation `iv=20` | 19/120 | **17/120** |
| shakeup | 22/120 | **32/120** |
| dilation + shakeup | 13/120 | 19/120 |

Read the dilation row. Off-baseline it looks like +6; on-baseline it is −2. But see
the resolution section below before believing either number — **paired per seed,
dilation is 3 up and 3 down, which is a null result, not a negative one.** What is
supported is that its apparent +6 came from substituting for a switched-off displaced
rung, not that it actively hurts.

**Current best known configuration: `DISPLACED_INTERVAL=3 DISPLACED_BATCH=1
ENABLE_ANCHORED_SHAKEUP=1` → 32/120**, against 13/120 with neither. Measure
everything new on top of that.

### What this protocol can and cannot resolve — read before reporting any delta

20 puzzles x 6 seeds = 120 graphs at a ~16% solve rate:

| | |
|---|---|
| 1 SE on a single arm | ~4.0/120 |
| 1 SE on a difference | ~5.7/120 |
| **resolvable at 2 SE** | **~11/120 and above** |

Every arm measured so far, paired against displaced-only:

| arm | total | per-seed diff | up/down | verdict |
|---|---|---|---|---|
| + shakeup | +13 | `[+3 +2 0 +7 0 +1]` | 4 / 0 | **real** |
| + dilation | −2 | `[-3 +2 -3 +2 -1 +1]` | 3 / 3 | noise |
| + dilation + shakeup | 0 | `[-3 -1 -3 -1 +4 +4]` | 2 / 4 | noise |

Only the shakeup result clears the bar, and it clears it two ways — the total exceeds
2 SE, and no seed regresses. The other two rows were reported as findings earlier in
the session; they are not. A sum can be negative while the paired seeds split evenly,
and that is a coin flip, not a verdict.

**Consequence for the tuning work.** Parameter sweeps (`costLimit`, `minDisplacement`,
the step fractions) will plausibly move things 3-5/120 — invisible here. Tuning needs
more graphs per arm, 50 puzzles x 6 seeds rather than 20, or the sweep will produce
noise that looks explainable.

An earlier reading of the `displaced off` column as "two expensive strategies starve
each other" was fitting a story to the wrong baseline. The flat per-seed spread that
suggested starvation is real, but the cause is simpler: two mediocre strategies
crowding out a good one that was not switched on.

## Open bug that casts doubt on two results above

`stage2-anchor-break-barrier-transfer` places multiple component vertices at
bit-identical coordinates — see `CONTROLLER_MAP.md`, "The transfer collapses component
vertices onto one point." Under this protocol it affects **11/20 runs at 90v and 16/20
at 60v**, mean 7-9 vertices collapsed per affected run. Not fixed.

It does not make crossing counts lie and does not prevent solving (12 of 16 affected 60v
runs solved). What it does is corrupt the input to every geometric heuristic, and hide
most of the worst region from the viewer.

**Two entries above were measured against it and should be re-read in that light:**

- **Repulsion bubble — rejected.** Designed and demonstrated on graphs 18 and 30, which
  have 24 and 14 vertices collapsed by this bug. Its "make room" premise was aimed at
  coincident geometry, not crowded geometry.
- **Dilation cascade — null.** Same two motivating positions. Its amplitude is derived
  from median nearest-neighbour spacing, which a stack drives toward zero, and its
  selector is local anisotropy, which a stack maximises. So it was both mis-scaled and
  mis-aimed by the artifact.

Neither should be revived until the transfer is fixed and the motivating positions are
re-derived from non-degenerate runs.

## Reference configuration changed 2026-09-08

`solver.js` now defaults `displacedInterval` to 4 and `displacedBatch` to 4
(`DISPLACED_DEFAULTS`), and both UIs seed from that export. **"Baseline" in the tables
above means displacement OFF and now requires `DISPLACED_INTERVAL=0`** — a bare run is a
displacement arm. No benchmark number exists for 4/4; the recorded figures are off
(13/120) and interval 3 batch 1 (19/120).

### Two arms measured 2026-09-08, both null

Paired against `DISPLACED_INTERVAL=3 DISPLACED_BATCH=1` (19/120), 90v, 6 seeds:

| arm | solved | paired total | verdict |
|---|---|---|---|
| `+ ENABLE_WIDE_STAGE1=1` | 19/120 `[2 4 2 2 5 4]` | 0 | noise |
| `+ ADAPTIVE_MAIN_LIST=40` | 17/120 | −2 | noise |
| `+ ADAPTIVE_MAIN_LIST=999` | 18/120 | −1 | noise |

Coverage is not worthless, it just does not convert: with every dirty vertex probed, the
median failure minimum drops 136 → 93 (paired mean −29.7 ± 11.1, n=120). More search on
the crossing landscape reaches a better position and buys no solves. See
`CONTROLLER_MAP.md`, "Stage 1 candidate coverage is 18 of ~73," for why reach is the
wrong axis and coverage the right one.

## Open — not yet measured
- **Cascade accept criterion.** It judges with `stage1Rollout`, which is descent-only
  and blind to the enabling effect it exists to produce. Should roll out with the full
  ladder. This is the most likely reason it declines good opportunities — including
  all 3 of 3 at the post-barrier seed.
- **Shakeup tuning.** `anchoredShakeupStall` (default 30), `anchoredShakeupMinNodes`
  (default 40). Never swept.
- **Shakeup at 60v**, against the 72.5% baseline. All of the above is 90v only.
- **Seed 4.** The exception in every arm — 5 baseline, 3 shakeup, 2 shakeup+displaced.
  The only seed these strategies actively hurt. Worth looking at directly.

## Commands

```sh
cd power
# firing rates for one seed, fast
DILATION_INTERVAL=20 node benchmark-stage2.js 20 90 900 12345 --deterministic-clock

# the real bar: six seeds
for s in 12345 1 2 3 4 5; do
  ENABLE_ANCHORED_SHAKEUP=1 node benchmark-stage2.js 20 90 900 $s --deterministic-clock
done
```

Env knobs: `ENABLE_ANCHORED_SHAKEUP`, `ANCHORED_SHAKEUP_MIN`, `DILATION_INTERVAL`,
`DILATION_ANISO`, `DILATION_SPREAD`, `DILATION_ROOM`, `POST_BARRIER_ROOM`,
`DISPLACED_INTERVAL`, `DISPLACED_BATCH`, `STRUCTURAL_MAX_NODES`, `WORK_PER_MS`.
