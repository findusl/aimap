# AIMAP mutation inventory drift, November 27, 2026

The production Rust inventory at `2fa2f03` contains **809 candidates**, compared with **826** at the frozen campaign revision `651896e`. **796** IDs match exactly. Of those, 185 moved to different lines while retaining their inventory identity. The historical-only set contains **30** IDs, and the current-only set contains **13**. These counts concern source identity. The frozen browser verdicts are in the [campaign report](2026-11-26-campaign.md).

Eleven historical-only IDs have source-level counterparts among the new keys. Nineteen come from sites now removed by the validation and IMAP cleanup. The removed sites consist of 13 in the redundant DNS label validator, three from the serialized IDLE acceptance guard, and three from the literal rejection tag guard already enforced by the IMAP client. The two keys on `claim_replay_actions` originate in the extracted replay helper.

## Focused stock Rust check

The stock pinned cargo-fallow 0.5.0 changed-line list selects exactly these 13 current-only IDs. The check uses cargo-nextest 0.9.152, Rust 1.89.0 and the existing Rust tests in an isolated checkout. Its outcomes apply to that selection. The 796 common IDs received no fresh mutation verdict in this check.

The clean and inactive-schema baselines each passed all **27** Rust tests, and the coverage map included all 27. The run finished in 1 minute 51 seconds with **7 killed**, **2 survived**, **2 no coverage**, and **2 compile errors**. It reached all 13 candidate outcomes and supersedes the earlier budget trial.

| Current ID | Function | Source change | Stock result |
| --- | --- | --- | --- |
| `9813eb460b0fe704` | `imap::enter_idle` | Return a default IDLE session | Compile error (`E0277`). The trait bound `imap::Idle: Default` is not satisfied |
| `6cce17e7d081b900` | `imap::enter_idle` | Ignore acceptance of IDLE | Killed by `supported_peers_acknowledge_idle_again_after_an_inbox_scan` |
| `0068bd5f36e374ab` | `Protocol::enqueue` | Return a default instead of queuing a command | Compile error (`E0277`). The trait bound `imap_next::imap_types::core::Tag<'_>: Default` is not satisfied |
| `9c76c18b74d392b2` | `Protocol::command` | Return success without sending an IMAP command | Killed by `lists_a_repeated_wire_mailbox_once` |
| `6c416944eb73e576` | `protocol::command_result` | Treat any incoming event as a successful completion | Killed by `lists_a_repeated_wire_mailbox_once` |
| `6646e472b8068e8a` | `protocol::command_result` | Recognize no command completion | Killed by `lists_a_repeated_wire_mailbox_once` |
| `f7b190e811980c68` | `protocol::command_result` | Discard the literal rejection event | Killed by `login_waits_for_literal_continuation_or_matching_rejection` |
| `5556d7e5a7a13fb3` | `model::normalize_host` | Accept an empty normalized hostname | Survived |
| `a67137761a0272ea` | `model::normalize_host` | Reject every hostname | Survived |
| `bb78e0fbac92a6b4` | `Watcher::apply_replay_actions` | Skip replay actions and retirement | No coverage in the stock Rust run |
| `a0d1b3a54cec59fc` | `Watcher::apply_replay_actions` | Invert the response to the replay claim | No coverage in the stock Rust run |
| `ea08fa6152ecdd4d` | `Watcher::claim_replay_actions` | Report a successful claim without checking Stop or retiring the candidate | Killed by `replay_claim_respects_pending_stop_or_a_closed_channel` |
| `142754b605602438` | `Watcher::claim_replay_actions` | Report an unsuccessful claim without retiring the candidate | Killed by `replay_claim_respects_pending_stop_or_a_closed_channel` |

The two new `claim_replay_actions` stubs were both killed by BT 033. Its direct claim check does not reach the caller’s opted-in action path, where both changed sites had no line coverage. Both `normalize_host` stubs survived their selected Rust tests. The public draft-validation test and opted-in rule edit browser case were outside this run. The two default-return stubs failed schema compilation and the tool confirmed the same compiler errors in isolated rebuilds.

## Focused browser follow-up

The documented browser mutation runner detected all four current IDs with a Rust survivor or no-coverage verdict. Each run selected one existing ordinary case using seed `aimap-fallow-v1`. Matching clean and inactive-schema controls passed. Each exact candidate failed the listed numbered assertion on two fresh deployments.

| Current ID | Native Rust result | Native browser result | Observed failure |
| --- | --- | --- | --- |
| `5556d7e5a7a13fb3` | Survived | Killed by TC 001-01 / with Test connection, step 2 | The valid draft's connection test never reports success. |
| `a67137761a0272ea` | Survived | Killed by TC 001-01 / with Test connection, step 2 | The valid draft's connection test never reports success. |
| `bb78e0fbac92a6b4` | No coverage | Killed by TC 037-02 / default, step 2 | The already processed invoice remains in INBOX after the opted-in edit. |
| `a0d1b3a54cec59fc` | No coverage | Killed by TC 037-02 / default, step 2 | The already processed invoice remains in INBOX after the opted-in edit. |

The [connection test](../../../../2_end-to-end-tests/no-connections/state-001-no-saved-connections.md#tc-001-01--saving-a-valid-connection-starts-it-automatically) uses the real fixture address. The [opted-in edit](../../../../2_end-to-end-tests/connected/state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md#tc-037-02--saving-an-edit-applies-the-new-move-action-to-a-processed-invoice) confirms the same previously read invoice appears only in Work/Receipts. Both replay mutations passed their ordinary prerequisites. The browser harness replayed that exact prerequisite route against clean, and the same route also passed with the inactive schema. The Rust and browser outcomes describe their own selections.

## Historical counterparts

Each pair follows the effect of a rewritten source site. The left ID remains historical.

| Historical ID | Current ID | Function |
| --- | --- | --- |
| `cfbc1f9873d91fff` | `9813eb460b0fe704` | `imap::enter_idle` |
| `3062ba5db4689e32` | `6cce17e7d081b900` | `imap::enter_idle` |
| `d2807bf0a41ea3b9` | `0068bd5f36e374ab` | `Protocol::enqueue` |
| `aaaac59a3e58b9cd` | `9c76c18b74d392b2` | `Protocol::command` |
| `0d5fa0a5fa907e20` | `6c416944eb73e576` | `protocol::command_result` |
| `f7d1e25f72269dfa` | `6646e472b8068e8a` | `protocol::command_result` |
| `68f92fbb9b879a3f` | `f7b190e811980c68` | `protocol::command_result` |
| `f751296749bb50e1` | `5556d7e5a7a13fb3` | `model::normalize_host` |
| `d795579a0cf026d9` | `a67137761a0272ea` | `model::normalize_host` |
| `d728a0c94f5b6c8c` | `bb78e0fbac92a6b4` | `Watcher::apply_replay_actions` |
| `30ab10b6396fd454` | `a0d1b3a54cec59fc` | `Watcher::apply_replay_actions` |

To reproduce the filter, add a root Cargo workspace with `5_backend` as its only member in a disposable checkout, and copy `5_backend/Cargo.lock` to the workspace root. Use the pinned tool versions above. Add `--list` to check scope without running tests.

```sh
cargo fallow mutants --frozen --format json --in-diff 651896e --jobs 4 \
  --timeout 20 --no-doctests \
  --file 5_backend/src/imap/mod.rs --file 5_backend/src/imap/protocol.rs \
  --file 5_backend/src/model.rs --file 5_backend/src/supervisor/worker/processing.rs
```

Existing checks for the changed code include the [IMAP tag](../../../../2_backend-tests/bt-007-imap-command-completion-tag.md), [literal refusal](../../../../2_backend-tests/bt-008-imap-synchronizing-literal-rejection.md), [IDLE](../../../../2_backend-tests/bt-029-imap-idle-capability.md), and [replay claim](../../../../2_backend-tests/bt-033-replay-action-cancellation-fence.md) backend tests. The [draft validation](../../../../2_backend-tests/bt-010-connection-draft-validation.md) and [opted-in rule edit](../../../../2_end-to-end-tests/connected/state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md#tc-037-02--saving-an-edit-applies-the-new-move-action-to-a-processed-invoice) are existing HTTP and browser oracles.
