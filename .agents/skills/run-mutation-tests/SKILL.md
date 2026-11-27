---
name: run-mutation-tests
description: Run AIMAP's backend mutation campaign in five parallel cargo-fallow batches using the ordinary browser E2E suite, reconcile native outcomes, and investigate surviving mutants.
---

# Run mutation tests

Mutate the Rust application in `5_backend/src`. The campaign oracle is the ordinary browser suite against the real application and external fixtures. Reserve the scale cases for separate verification. Existing backend tests can explain a survivor during triage.

## Run five batches

1. Freeze one source revision, browser case registry, seed, fixture binaries and toolchain. Run the adapter from that frozen checkout so ongoing test improvements cannot enter the campaign. Use fresh output directories under `.local/`. The [mutation runner guide](../../../8_tooling/e2e/mutation/README.md#coverage-selected-batches-with-cargo-fallow) owns prerequisites and pinned tool versions.
2. Follow the [five-batch command recipe](references/five-batches.md). Partition the **mutant inventory by source file**. All five batches get the same complete ordinary case registry. Validate that the five native inventories cover each original candidate exactly once. Let cargo-fallow select and prioritize tests for each mutant. The adapter runs one sequential, history-aware browser chain at a time within each batch.
3. Warm the target-only coverage map once. Its measurement window starts after setup and prerequisites and ends after the target assertions. A cache hit requires identical staged inputs. Let the native tool validate the key and retain its conservative selection when coverage is unknown. Keep the clean and inactive-schema reference runs enabled in each batch and verify that each passed every expected variant.
4. Triage as results arrive. The live journal is `source/target/fallow-mutation/aimap/journal-*.jsonl` under each batch output. Retain a hard link on the same filesystem while the journal exists if you need streaming or restart evidence. Read complete lines and join them to the original inventory by ID. The final native report is `result.json`. On interruption, keep the old evidence. Resume only from a matching native journal key and candidate tier, or rerun the affected scope in a fresh output directory. Reconcile superseded attempts once per ID.

## Investigate survivors

Group candidates by shared behavior and the observation that would distinguish it. Try the cheapest existing specified check that can reach the change before adding coverage. Reuse a focused check across related candidates and verify each exact ID before crediting it. Bound exploratory runs by scope and time, and record what remains when the budget expires.

- **Establish what ran.** Record the native ID, source change, actual tier, selected variants, executed prerequisites and steps. Keep the request, chain trace and executable identity from `calls/mutant-<id>-*/`. A native survivor passed its selected cases. Claim a full ordinary-suite pass only after checking every key against that exact mutant and a matching clean control.
- **Find the observable difference.** Who can see it, through which interface, and under what conditions? Follow the next state transition when the immediate UI looks right. For an expected absence, establish progress with a later successful message, completed save, or fixture event. Explain what the code protects even when the effect is internal.
- **Prove the finding.** Compare clean and exact active runs with the same seed, test snapshot, fixture inputs and prerequisite history. For a schema mutation, also use the inactive schema as a control. Copy the batch's schema executable outside its live work directory and use the captured activation record via `AIMAP_FALLOW_ACTIVE_FILE` (descriptor 9). For a rebuild use the archived executable or reproduce the exact replacement from frozen source. Scratch executable paths are reused. A displayed source splice can group operators differently from the compiled schema arm. Credit the numbered assertion that actually failed, confirm clean teardown, and repeat a newly observed failure.
- **Choose the test boundary.** Prefer a specified browser or public API case with an outcome observable by a user or an external fixture. Update the owning specification before filling a gap. Use a focused backend check for technical requirements the public workflow masks, such as wire conformance, fault recovery or deterministic timing. Assert diagnostics when their operator-facing meaning is specified. Record ambiguous product behavior as a decision. Claim redundancy only with an invariant covering supported inputs and side effects.
- **Keep follow-up evidence separate.** A filtered run describes the cases it exercised. For a workload-dependent candidate, use the optional [scale follow-up](../../../8_tooling/e2e/mutation/README.md#scale-follow-up) on eligible survivors and schema candidates without ordinary line coverage. Preserve the native result and credit each exact, matched follow-up independently.

## Report

Give each investigated ID one primary disposition and a link to the evidence. Record whether the evidence is an exact replay or a source-based inference. Distinguish tests present at the freeze from tests added during triage, including ones reused for a sibling mutant.

After source changes, compare IDs across inventories, retain verdicts with their original revisions, and verify new IDs independently.

Report the frozen revision, seed, registry size, wall time, and all native statuses. Keep `no_coverage`, `compile_error`, `timeout`, `runtime_error`, and `flaky` distinct from `survived`. Setup-only code can have zero target coverage even when startup would visibly fail. Finish when all inventory IDs are reconciled, pending or inconclusive work is identified, and any changed tests pass together on the clean application. Report exact replay improvements separately from the frozen totals.
