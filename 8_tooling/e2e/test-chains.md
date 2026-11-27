# End-to-end test chains

A chain runs successive [acceptance cases](../../2_end-to-end-tests/AGENTS.md) against the same live AIMAP deployment, browser session, and external fixtures. The runner's state enum uses the stable state IDs from the Markdown specifications. Begin each fresh chain with a verified clean test deployment in [State 001](../../2_end-to-end-tests/no-connections/state-001-no-saved-connections.md) and fresh fixtures.

## Choosing the next case

Before launching the browser, produce a numbered plan for the selected cases using the seed. Assume each planned case succeeds and advance the plan through its declared destination. Coverage requires an actual pass on a live deployment.

1. From the current state, use a recorded random seed to choose an eligible case variant still needed for coverage. Match its specified starting state, fixture requirements, and any required history.
2. When no uncovered variant is eligible, choose an uncovered target and trace compatible producers backwards to the current state. Use the seed to choose among valid routes and schedule the route forwards. A state or case may be revisited, including through an ordinary user workflow such as deleting and re-adding a connection. Bound the search for a route so a cycle cannot stall coverage.
3. Use the same executable case with all its steps and assertions whether it is the target or a prerequisite. A live pass establishes its declared destination and counts once toward coverage of that case and variant. Cover every specified input variant, optional step taken and skipped, and required history. Other predecessors are interchangeable when they satisfy the starting conditions.
4. Prefer extending the current chain. If remaining targets cannot be reached from it, plan a new chain from State 001. Report targets for which no route can be found within the search limit. A full run accounts for every selected variant as passed, failed, or unexecuted.

### Required next case

A case can declare one required successor by case ID in its Markdown with `**Required next case**: TC SSS-CC`. The first time the planner inserts the source case ID anywhere in the plan, insert an eligible variant of the successor immediately after it in the same chain. Count this requirement once per source case ID, across all its input variants and chains. The successor runs even when it is outside the selected coverage targets. A selected successor earns its own coverage on a live pass. Later uses of the source may be followed by any eligible case. Reports mark the required step with the `successor` role when it is inserted to satisfy the requirement and with `target` when it is the route's chosen target.

Apply the same rule when the successor has a required next case of its own. Honor the eligibility and history of every variant after applying the preceding case's declared destination. Count each case in the sequence toward the route limit. If the immediate sequence cannot be planned with the cases allowed in the current phase, try a different route or eligible variant before reporting the target unreachable. An ordinary case may name only an ordinary successor. A scale case may name an ordinary or scale successor, with the sequence remaining in the scale phase.

In a seeded plan, when the chosen eligible case can also follow an eligible uncovered source immediately, schedule that source and the chosen case together. Among equally short compatible routes, try outstanding selected successor variants before variants whose coverage is already planned or outside the selection. Keep seeded choices among equally preferred variants. Check at startup that a source case has at least one declared destination matching its successor's starting state. Route search still verifies state details and the eligibility of each chosen variant.

### Ordered mutation checks

Set `AIMAP_E2E_PRIORITY` to a nonempty JSON array of unique, exact ordinary variant keys in descending priority, for example `["003-01/after edit / keep stored password","003-03/keep stored password"]`. This list supplies the entire selection, including when `AIMAP_E2E_CASE` is set. Reject malformed input, unknown or scale variants, the scale group, replay and multiple workers before opening a browser.

Plan the first outstanding variant even when a lower-ranked case is already eligible. If the target is eligible and any required successor sequence can be completed, run it immediately. Otherwise, use the fewest complete ordinary cases that establish its starting conditions from the current state and complete any required successor sequences. The route limit of 16 cases includes the target and required successors. Among equally short compatible routes prefer the one that covers the most distinct outstanding selected variants, then the one that includes the highest-ranked of the differing variants. Resolve remaining ties deterministically. Count selected prerequisites and successors toward coverage when they pass.

If there is no bounded route to the current target, try it from fresh State 001 before planning lower-ranked targets. Record a target unreachable from that fresh state as unexecuted and continue planning the remaining targets. Execute chains sequentially. The first live case or deployment failure stops the ordered run, including subsequent chains and recovery. Retain its trace, all observed prerequisite failures, and the status of every selected variant.

### Measuring one browser variant

For native mutation coverage, run one exact ordinary `AIMAP_E2E_CASE` key on a fresh managed backend built with LLVM coverage and `--cfg aimap_fallow_coverage`. Set `AIMAP_FALLOW_PROFILE` to a new absolute literal `.profraw` path in the invocation's private import directory. Require one worker and a prebuilt backend. Reject replay, external deployment, ranked batches and active schema mutation while measuring. Run the usual seeded route and stop on the first failure.

At the first numbered target step, after prerequisites, overview navigation and any in-case fixture preparation, wait for the backend to acknowledge a counter reset. Immediately after the target and fixture assertions, have that same backend serialize its counters and acknowledge capture. Any required successors that follow the target run after capture. Publish the complete snapshot atomically. Keep automatic exit profiles outside the import directory. A missing acknowledgement, invalid snapshot, unexpected process exit or unsuccessful run invalidates measurement. Only an instrumented build serving a loopback test deployment may enable the controls. Counters include concurrent backend work executed during the window, including work started earlier. They exclude asynchronous effects that occur after the last awaited assertion.

For Unix schema execution, the native launcher supplies a private regular file at `AIMAP_FALLOW_ACTIVE_FILE` containing the upstream descriptor-9 activation record. Reopen it independently for each managed backend and pass the open file on child descriptor 9. This protocol supports macOS and Linux. An ordered run attributes a numbered case failure to an assertion only when the executable case reports a matcher failure. A runner or action timeout and infrastructure failures remain distinct in the trace. Deployment, measurement, fixture transport and cleanup failures alone cannot establish a mutant kill.

## Executing the plan

Run each chain's cases in sequence, preserving its deployment, browser session and fixtures. Carry forward the actual saved connections, mailbox identities, messages, and other inputs the next case relies on. For example, starting a connection after editing its address uses the edited connection and its second mailbox. [TC 003-03 and TC 003-01](../../2_end-to-end-tests/manually-stopped/state-003-manually-stopped-connection-to-imap-push-online-no-rules.md)

A bounded worker pool can run independent chains concurrently. Default to one worker and allow selection of two or four workers. For the same seed and selection, every worker count uses the same initial chain numbers, case order and roles, with the same synthetic fixture inputs for matching executed histories. Assign the deployment, browser context, fixture processes and listening ports independently per managed chain.

Run against a single existing deployment only with one worker. A fixed decision fixture port or a custom decision URL also requires one worker. For managed parallel deployments, bind each decision fixture to an OS-assigned port and direct only its chain's application to that port.

Cases using [STORAGE_FAULTS](fixtures/storage/spec.md#storage_faults) require a runner-managed deployment. Existing-deployment runs omit these cases from default selection and route planning. An explicit selection or replay requiring such a case is rejected before opening the browser.

## Failure and replay

On the first unmet expectation, stop that chain. Its resulting state is uncertain. Let the independent chains finish their planned work. Record the seed, planned chain and ordered executed trace, including case IDs, variants, fixture inputs and events needed for replay, the first failing step, and the remaining unexecuted steps and cases. Replay a recorded chain on a clean deployment to reproduce the history that exposed the failure. When an input reuses a listening port allocated earlier in the chain, compare which fixture supplied the port. Each deployment receives its own allocation.

When a case expects a successful rule save, wait for the list confirmation or a visible rejection in the rule editor. Report the rejection at the save step as soon as it appears. A pending or queued save continues waiting for its outcome.

After an interrupted batch, plan recovery for variants that still lack a live pass. Plan from a fresh State 001 and verify that state at the start of each recovery chain. Assign each uncovered variant as a target in at most one recovery batch in its phase. Use the seed, phase and executed outcomes to determine recovery routes and new chain numbers, excluding failed variants as prerequisites. Carry forward required adjacencies whose source and successor both passed consecutively in one live chain. When recovery inserts a source with no such live pair, require its successor on the source's first insertion in that recovery plan. Keep all observed failures in the run result, even when a later pass establishes coverage. An attempted variant with a failure and no pass is failed. A variant with no completed attempt is unexecuted.

## Scale cases

Schedule ordinary cases first in a full run, using only ordinary cases as prerequisites during that phase. Reserve these scale cases for the final phase.

- [TC 035-03 — 100 active connections](../../2_end-to-end-tests/multiple-connections/state-035-two-active-connections-to-imap-push-online-only-one-with-a-move-rule.md#tc-035-03--all-100-active-connections-sort-successive-arrivals)
- [TC 013-09 — 1,000 emails in one burst](../../2_end-to-end-tests/connected/state-013-active-connection-to-imap-push-online-one-text-move-rule.md#tc-013-09--sort-a-burst-of-1000-emails-and-the-next-arrival)
- [TC 013-10 — one 100 MiB email](../../2_end-to-end-tests/connected/state-013-active-connection-to-imap-push-online-one-text-move-rule.md#tc-013-10--sort-a-100-mib-email-and-the-next-ordinary-arrival)
- [TC 017-08 — AI rule on one 100 MiB email](../../2_end-to-end-tests/connected/state-017-active-connection-to-imap-push-online-one-true-or-false-ai-rule.md#tc-017-08--use-the-body-of-a-100-mib-email-to-sort-it-and-handle-the-next-arrival)

Finish the ordinary attempts and ordinary recovery before starting the scale phase. If a plan continues a chain from the ordinary phase into the scale phase, run its ordinary prefix after the other ordinary chains and any recovery for targets outside that prefix. Keep the same deployment, browser state and fixtures live for the scale continuation. If that prefix fails, finish ordinary recovery before proceeding with independent scale chains and planning scale recovery.

These cases verify sorting during the workload and on the next arrival. They set no throughput or latency target. Support selecting the ordinary or scale group independently with the same planner and cases. Use ordinary prerequisites to reach scale starting states in the scale phase.
