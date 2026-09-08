# PLANARITY / power

The main project. `../tutte/` is a completed detour — see its `CLAUDE.md` before borrowing
anything from it. Tactical detail lives in `ALGO_ARCHIVE.md`, `METRICS.md`,
`BENCHMARK_METHODOLOGY.md`, `SOLVER_AUDIT.md`, `CONTROLLER_MAP.md`, `TESTING_QUEUE.md`.

## Goal — read first
Solve planarity in a way that is **human-accessible and machine-iterable at the same time**.

Two requirements, both binding:

- **Human-accessible.** The process must be one a person could follow, learn, and carry out
  by hand — moves a human would recognize as reasonable, for reasons a human could state.
- **Machine-iterable.** It must still be a procedure that can be run, measured, and improved
  by iteration, not only narrated.

Solving the graph is table stakes. A solver that raises solve rate by a method no human could
follow has **not** advanced this project.

## Why Tutte does not close it
`../tutte/` reaches crossing-free drawings and is essentially done as a proof of concept. It
nonetheless fails the goal on two counts, and the second is the more serious:

1. **The algorithm is gray-area at best.** Barycentric relaxation to a fixed point is not a
   thing a person does or intuits, even when the individual move (pull a vertex to its
   neighbours' average) looks local and reasonable.
2. **It depends on an initial placement no human would produce.** The boundary is pinned to a
   convex polygon, taken from the generator's own pre-scramble drawing. The guarantee is a
   property of that setup, not of the moves. A human facing a scrambled drawing has no such
   starting configuration and no way to construct one.

Take motivation from Tutte freely — several current heuristics came from watching its traces.
Take numbers from it never; see `../tutte/CLAUDE.md` and the two-codebases note.

## What legibility means here
Adjacency is not withheld — the edges are drawn and the solver may use neighbours freely. What
is disallowed is the *method*: a global algorithm emitting an answer in one opaque step, which
no human could arrive at by looking. The constraint is legibility of the process, not
restricted access to information.

## Practice
- `interactive.html` is the lead workflow: play the game, watch the solver, diverge into manual
  control. Heuristics are expected to originate there and then be formalized — "sore thumb"
  vertices, barrier edges, and packing-as-you-go all did (`ALGO_ARCHIVE.md`).
- `solver.js` is the single source of truth for active algorithms; `solver.html` and
  `benchmark.js` evaluate the same `solverStep()`.
- A strategy may be rejected for being illegible even when it benchmarks well, and several have
  been rejected for firing at moments a human could see were wrong.
