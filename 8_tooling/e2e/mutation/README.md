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
