# Backend mutation testing through the browser

This runner applies [cargo-mutants](https://mutants.rs/list.html) patches to
the AIMAP Rust backend and checks them through the existing Playwright
`tests/chains.spec.ts` acceptance suite. Mutation runs select all ordinary variants by default and
use the same seed for the baseline and each mutant. They exclude the scale
variants.

## Install and run

Use a disposable linked Git worktree on macOS or Linux. The runner temporarily
changes one backend source file at a time and holds a worktree-local lock.
Install the [browser prerequisites](../README.md), populate the Cargo caches,
and put cargo-mutants 27.1.0 on PATH. From the isolated worktree root:

```sh
cargo install cargo-mutants --locked --version 27.1.0
cargo fetch --locked --manifest-path 5_backend/Cargo.toml
cargo fetch --locked --manifest-path 8_tooling/e2e/fixtures/Cargo.toml
npm ci --prefix 8_tooling/e2e
(cd 8_tooling/e2e && npx playwright install --only-shell chromium)

node 8_tooling/e2e/mutation/run.mjs inventory --out .local/mutant-inventory
node 8_tooling/e2e/mutation/run.mjs run --out .local/mutation-run --sample 12 --workers 4
```

Use a new output directory for each command. `--sample N` takes the first N
IDs in a seeded hash order over the complete inventory. `--sample-seed`
changes that order. Omit `--sample` and `--ids` to test the entire inventory,
or use `--ids rust-1,rust-2` to run specified candidates. IDs depend on the
inventory revision and framework version. `--seed` sets the browser chain
seed. `--workers` sets chain workers per acceptance run and defaults to 1.
Use `--cases` for a smoke check of selected variants. Each browser run has a
600-second deadline by default. Change it with `--timeout`.

## Scope and outcomes

- The inventory includes every candidate emitted by cargo-mutants for the
  backend package. Its operators cover function return replacement, binary
  and unary operators, and match arms and guards. The default skip for
  function calls such as `with_capacity` is disabled. Rust test modules are
  excluded by cargo-mutants. The browser assets, fixtures, tests, tooling,
  dependencies, and SQL migrations are outside the mutation scope.
- The driver runs `cargo build` as a viability check. The browser deployment
  uses the exact executable produced in the worktree and skips its default
  app build. Managed services get their own loopback ports and temporary
  state. Playwright runs only `tests/chains.spec.ts`.
- A `survived` outcome requires Playwright success and the same passing
  ordinary variants as the green baseline. A partial pass in a smoke check
  is recorded as `passed-smoke`.
- A `killed` outcome records a failed browser expectation, an app-facing
  browser action failure, an observed unexpected AI request, or an app
  startup exit. When the suite records such a failure, the driver can stop
  the remaining browser run and preserves the failure seen before shutdown.
  Whole-run deadlines, step deadlines without
  an app-facing failure, and app readiness deadlines are `timeout`.
- Rust compiler rejection is `invalid`. Other errors, such as a fixture
  launch failure or an incomplete run without a recognized app failure,
  are `infrastructure`. The logs preserve details for review.

The output directory contains the complete framework inventory, selected
IDs, checkpointed outcomes in `results.json`, and per-run traces and logs.
Use a candidate's file, operator, location and diff to review survivors.
Survival can reflect equivalent behavior, unexercised code, or a change
the browser suite does not assert.

## Coverage-selected batches with cargo-fallow

The `fallow.py` launcher uses cargo-fallow 0.5.0 and cargo-nextest 0.9.152.
It stages a private Cargo workspace from the current backend, migrations, frontend
and browser suite. The mutation target is the AIMAP Rust binary. Its sole Cargo
test target exposes the registered ordinary browser variants. Every `--case`
argument is one exact variant key, including its history. With no case arguments
the native catalog contains every ordinary variant. Scale variants are available
through the optional follow-up below.

Use Python 3.10+, the browser prerequisites above, a populated Cargo cache and
the Rust `llvm-tools-preview` component matching the active compiler. The launcher
accepts macOS and Linux. Native end-to-end verification used macOS arm64. Linux
requires a readable `/proc` for the process guard and `/dev/fd/9` for schema activation.
The full Linux Rust and browser workflow remains unverified. Put both pinned release executables on PATH, or specify
their absolute paths via `CARGO_FALLOW` and `CARGO_NEXTEST`. Run from any
directory, with a fresh output path for each invocation.

```sh
python3 8_tooling/e2e/mutation/fallow.py inventory --out .local/fallow-list
python3 8_tooling/e2e/mutation/fallow.py inspect --id 9a390283c0e26bf3 --out .local/fallow-map
python3 8_tooling/e2e/mutation/fallow.py run --file 5_backend/src/imap/folders.rs \
  --max-mutants 1 --out .local/fallow-one
```

Live assets and the compiler shim are copied into each run. Complete coverage maps are reused through a native key that includes staged source, browser cases, seed, fixture binaries and bridge code. Verdict journals remain local to each run.

Inventory produces native candidate IDs and the case registry without running
tests. Inspect takes an ID from the inventory and builds or reads the native
reference map. Run uses cargo-fallow's coverage selection, ordering, guards,
mutant execution and confirmation. Restrict a smoke run with repeated
`--case`, `--file` and `--max-mutants`. Use `--no-schema` to force native
rebuilds. A result from a reduced registry describes only those cases.

Each clean, inactive schema and per-case measurement invocation executes the
actual browser case. Measurement resets counters after prerequisites and the
harness navigation, snapshots the server after the target assertions, and
excludes process-exit profiles. Missing or invalid target profiles invalidate
the observation. Baseline failures, missing variants and failed-alone cases
make the campaign incomplete. Unknown coverage must retain cargo-fallow's
conservative native selection.

For mutants the launcher privately calls the real nextest on prepared binaries
with cargo-fallow's actual filter, exclusions and priorities. Each short-lived
test proxy records its identity and Cargo's exact backend executable. The
launcher sends the resulting ordered keys as `AIMAP_E2E_PRIORITY` to one
single-worker browser run. On Unix, schema selection comes from cargo-fallow's
validated active record on descriptor 9. The deployment opens that record on
the same descriptor in each mutated server. Rebuild invocations use the
compiled scratch binary.

Each selected variant that passes counts once, including a requested variant
used as a prerequisite. An attributable assertion failure names the exact
executed variant and step, even if it was an unrequested prerequisite.
Unexecuted cases receive no success event. Infrastructure failures, incomplete
runs and broken measurement evidence cannot supply a kill or a pass.
If the preceding route has no passing clean reference, the adapter replays that chain against a saved clean binary before reporting its assertion. Confirmation executes a fresh browser run from the filter cargo-fallow
actually issues. The output holds the native JSON, catalog, ordered selections,
executable provenance, logs and per-invocation browser traces. Native timeouts,
runtime errors, flaky results and exclusions require investigation. A targeted
survivor or `no_coverage` is a coverage-selected finding. To establish a
full-suite survivor, run the full ordinary control with `--no-selection`.

When a required successor fails after the route's selected target, the trace keeps
the successor's identity and step. The adapter can report the selected target as
failed when an assertion fails at the same numbered step of the same successor
variant in its exact isolated ordered run and clean controls pass. An ambiguous
successor failure makes the run inconclusive. A required suffix does not extend
the target's LLVM counter window.

### Scale follow-up

Supply repeatable `--scale-case` arguments to run exact scale variants once the
ordinary native report is available. The ordinary coverage map, test selection
and `result.json` still describe the ordinary suite.

```sh
python3 8_tooling/e2e/mutation/fallow.py run --file 5_backend/src/imap/protocol.rs \
  --scale-case 017-08/default --out .local/fallow-imap-size
```

A follow-up runs each requested variant with its normal browser prerequisites
and the ordinary seed. It dispatches only native survivors and schema candidates
whose native report says no ordinary test executed the changed line. A rebuild
without ordinary coverage has no captured active executable. The launcher
retains the native clean and inactive-schema builds and records successful
rebuild executables before Cargo reuses the scratch path. An ordinary survivor's
schema activation comes from its captured native record. A schema candidate
without line coverage uses the recorded native ID in the same activation format.

`scale-result.json` records the ordinary status and the scale outcome for each
candidate tested. Each variant has its own clean control and, for schema
candidates, an inactive-schema control. The follow-up credits `detected` when
the selected scale case fails the same numbered assertion twice with matching
prerequisites and fixture inputs. It stops testing that candidate after detection.
A missing binary, a failed control, a prerequisite failure, or an unconfirmed
assertion yields `inconclusive`. The trace directories contain the executable
hash, activation record when applicable, and browser result. Scale outcomes
remain in the sidecar, independent of the native ordinary totals.

## Campaign reports

- [Dry-run sorting verification](reports/2026-11-29-dry-run.md) and its [107-candidate index](reports/2026-11-29-dry-run-candidates.tsv).
- [November 29, 2026 move confirmation after concurrent deletion](reports/2026-11-29-uc160-concurrent-deletion.md).
- [November 29, 2026 connection Action history verification](reports/2026-11-29-uc160.md) and its [286-candidate index](reports/2026-11-29-uc160-candidates.tsv).
- [November 26–27, 2026 backend mutation campaign](reports/2026-11-26-campaign.md) and its [826-candidate index](reports/2026-11-26-candidates.tsv).

## Verifying a feature

[inventory.tsv](inventory.tsv) tracks the complete backend candidate list in Git. Each line records the native ID, source file and operator, sorted by ID. It was initialized from the backend at `68e244f`. An inventory records which candidates exist. Campaign verdicts and the revision that produced them belong in the [reports](reports/).

From the feature checkout, set `base` to the revision before its first change and `run` to a fresh output directory under `.local`. Use the pinned tools and browser prerequisites above. Generate the complete catalog and the native changed-line selection:

```sh
python3 8_tooling/e2e/mutation/fallow.py inventory --out "$run/all"
python3 8_tooling/e2e/mutation/fallow.py inventory --since "$base" --out "$run/changed"
git show "${base}:8_tooling/e2e/mutation/inventory.tsv" > "$run/previous.tsv"
LC_ALL=C comm -13 "$run/previous.tsv" "$run/all/inventory.tsv" > "$run/added.tsv"
LC_ALL=C comm -23 "$run/previous.tsv" "$run/all/inventory.tsv" > "$run/removed.tsv"
LC_ALL=C comm -23 "$run/added.tsv" "$run/changed/inventory.tsv" > "$run/outside-diff.tsv"
```

For the first feature verified after inventory initialization, read `previous.tsv` from the commit introducing the inventory if the feature base predates that file. Keep the feature base for `--since`.

If the changed-line inventory has entries, use the same scope for execution:

```sh
python3 8_tooling/e2e/mutation/fallow.py run --since "$base" --out "$run/tested"
```

The launcher makes the comparison commit available in the staged checkout. Cargo-fallow includes tracked changes and new source files there. The native filter also exercises existing IDs on touched lines. If `outside-diff.tsv` contains new IDs, run their source files using repeated `--file` arguments. Use the full ordinary browser registry throughout. The native coverage map prioritizes cases per mutant. Follow the [scale follow-up](#scale-follow-up) for relevant remaining candidates.

For a large selection, freeze the checkout and partition by file using the [parallel batch recipe](../../../.agents/skills/run-mutation-tests/references/five-batches.md). Give a file with outside-diff IDs to a full-file batch once. For the remaining changed files, use `--since "$base"` together with their `--file` arguments. Warm the shared coverage map once, then run independent batches within available disk and CPU. Record each batch's inventory with the same filters as its run. Reconcile the union against `changed/inventory.tsv` plus `outside-diff.tsv`, and report any extra full-file candidates separately.

Each simultaneous batch compiles Rust and runs its own full clean and inactive browser controls. Count that cost when choosing how many batches to launch. If a clean control times out under contention, replay its history on the archived clean executable. Retry the affected partition with the same selection and fewer simultaneous batches or a lower `CARGO_BUILD_JOBS`.

Match every selected ID to its actual status in `result.json`. Investigate survivors and candidates with no coverage using the [mutation skill](../../../.agents/skills/run-mutation-tests/SKILL.md#investigate-survivors). Record the feature and base revision, tested scope, outcome totals, remaining IDs and their dispositions in a tracked report. Keep detailed execution traces local. After final reconciliation, copy the complete `all/inventory.tsv` to the tracked inventory. Removed IDs retain their historical verdicts in the original reports.
