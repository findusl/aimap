# End-to-end test chains

A chain runs successive [acceptance cases](../../2_end-to-end-tests/AGENTS.md) against the same live AIMAP deployment, browser session, and external fixtures. The runner's state enum uses the stable state IDs from the Markdown specifications. Begin each fresh chain with a verified clean test deployment in [State 001](../../2_end-to-end-tests/no-connections/state-001-no-saved-connections.md) and fresh fixtures.

## Choosing the next case

1. From the current state, use a recorded random seed to choose an eligible case variant still needed for coverage. Match its specified starting state, fixture requirements, and any required history. Carry forward the actual saved connections, mailbox identities, messages, and other inputs the next case relies on. For example, starting a connection after editing its address must use the edited connection and its second mailbox. [TC 003-03 and TC 003-01](../../2_end-to-end-tests/manually-stopped/state-003-manually-stopped-connection-to-imap-push-online-no-rules.md)
2. When no uncovered variant is eligible, choose an uncovered target and trace compatible producers backwards to the current state. Use the seed to choose among valid routes and execute the route forwards. A state or case may be revisited, including through an ordinary user workflow such as deleting and re-adding a connection. Bound the search for a route so a cycle cannot stall coverage.
3. Run the same executable case with all its steps and assertions whether it is the target or a prerequisite. A pass establishes its declared destination and counts once toward coverage of that case and variant. Cover every specified input variant, optional step taken and skipped, and required history. Other predecessors are interchangeable when they satisfy the starting conditions.
4. Prefer continuing the live chain. If remaining targets cannot be reached from it, plan a new chain from State 001. Report targets for which no route can be found within the search limit. A full run accounts for every selected variant as passed, failed, or unexecuted.

## Failure and replay

On the first unmet expectation, stop that chain. Its resulting state is uncertain. Record the seed and the ordered trace from the clean start, including case IDs, variants, fixture inputs and events needed for replay, the first failing step, and the steps left unexecuted. Replay the recorded sequence on a clean deployment to reproduce the history that exposed the failure. Any further coverage starts in a fresh chain and retains the original failure in the run result.

## Scale cases

Schedule ordinary cases first in a full run, using only ordinary cases as prerequisites during that phase. Reserve these scale cases for the final phase.

- [TC 035-03 — 100 active connections](../../2_end-to-end-tests/multiple-connections/state-035-two-active-connections-to-imap-push-online-only-one-with-a-move-rule.md#tc-035-03--all-100-active-connections-sort-successive-arrivals)
- [TC 013-09 — 1,000 emails in one burst](../../2_end-to-end-tests/connected/state-013-active-connection-to-imap-push-online-one-text-move-rule.md#tc-013-09--sort-a-burst-of-1000-emails-and-the-next-arrival)
- [TC 013-10 — one 100 MiB email](../../2_end-to-end-tests/connected/state-013-active-connection-to-imap-push-online-one-text-move-rule.md#tc-013-10--sort-a-100-mib-email-and-the-next-ordinary-arrival)

These cases verify sorting during the workload and on the next arrival. They set no throughput or latency target. Support selecting the ordinary or scale group independently with the same planner and cases. A dedicated scale job reaches its starting states through the same ordinary transitions.
