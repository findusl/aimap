# AIMAP mutation inventory drift, November 27, 2026

The production Rust inventory at `2fa2f03` contains **809 candidates**, compared with **826** at the frozen campaign revision `651896e`. **796** IDs match exactly. Of those, 185 moved to different lines while retaining their inventory identity. The historical-only set contains **30** IDs, and the current-only set contains **13**. These counts concern source identity. The frozen browser verdicts are in the [campaign report](2026-11-26-campaign.md).

Eleven historical-only IDs have source-level counterparts among the new keys. Nineteen come from sites now removed by the validation and IMAP cleanup. The removed sites consist of 13 in the redundant DNS label validator, three from the serialized IDLE acceptance guard, and three from the literal rejection tag guard already enforced by the IMAP client. The two keys on `claim_replay_actions` originate in the extracted replay helper.

## Focused stock Rust check

The stock pinned cargo-fallow 0.5.0 changed-line list selects exactly these 13 current-only IDs. The check uses cargo-nextest 0.9.152, Rust 1.89.0 and the existing Rust tests in an isolated checkout. Its outcomes apply to that selection. The 796 common IDs received no fresh mutation verdict in this check.

The clean baseline passed all **27** Rust tests. Its clean build took 2 minutes 39 seconds, already beyond the 150-second mutant-start budget. The run was stopped during the coverage build. **All 13 rows have no fresh mutation result.** No current native kill, no-coverage or compiler verdict is assigned.

| Current ID | Function | Source change | Stock result |
| --- | --- | --- | --- |
| `9813eb460b0fe704` | `imap::enter_idle` | Return a default IDLE session | No fresh result |
| `6cce17e7d081b900` | `imap::enter_idle` | Ignore acceptance of IDLE | No fresh result |
| `0068bd5f36e374ab` | `Protocol::enqueue` | Return a default instead of queuing a command | No fresh result |
| `9c76c18b74d392b2` | `Protocol::command` | Return success without sending an IMAP command | No fresh result |
| `6c416944eb73e576` | `protocol::command_result` | Treat any incoming event as a successful completion | No fresh result |
| `6646e472b8068e8a` | `protocol::command_result` | Recognize no command completion | No fresh result |
| `f7b190e811980c68` | `protocol::command_result` | Discard the literal rejection event | No fresh result |
| `5556d7e5a7a13fb3` | `model::normalize_host` | Accept an empty normalized hostname | No fresh result |
| `a67137761a0272ea` | `model::normalize_host` | Reject every hostname | No fresh result |
| `bb78e0fbac92a6b4` | `Watcher::apply_replay_actions` | Skip replay actions and retirement | No fresh result |
| `a0d1b3a54cec59fc` | `Watcher::apply_replay_actions` | Invert the response to the replay claim | No fresh result |
| `ea08fa6152ecdd4d` | `Watcher::claim_replay_actions` | Report a successful claim without checking Stop or retiring the candidate | No fresh result |
| `142754b605602438` | `Watcher::claim_replay_actions` | Report an unsuccessful claim without retiring the candidate | No fresh result |

The two default-return stubs would require `Default` for `Tag` and `Idle`, respectively. The pinned definitions lack those implementations. This is a source-based compiler expectation. The Rust tests directly drive the IMAP command and replay-claim paths. The public draft check and opted-in action cases provide other candidate oracles outside this stock Rust run.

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
cargo fallow mutants --frozen --format json --in-diff 651896e --jobs 1 \
  --timeout 20 --time-budget 150 --no-doctests \
  --file 5_backend/src/imap/mod.rs --file 5_backend/src/imap/protocol.rs \
  --file 5_backend/src/model.rs --file 5_backend/src/supervisor/worker/processing.rs
```

Existing checks for the changed code include the [IMAP tag](../../../../2_backend-tests/bt-007-imap-command-completion-tag.md), [literal refusal](../../../../2_backend-tests/bt-008-imap-synchronizing-literal-rejection.md), [IDLE](../../../../2_backend-tests/bt-029-imap-idle-capability.md), and [replay claim](../../../../2_backend-tests/bt-033-replay-action-cancellation-fence.md) backend tests. The [draft validation](../../../../2_backend-tests/bt-010-connection-draft-validation.md) and [opted-in rule edit](../../../../2_end-to-end-tests/connected/state-037-active-connection-to-imap-push-online-invoice-marked-read-by-rule.md#tc-037-02--saving-an-edit-applies-the-new-move-action-to-a-processed-invoice) are existing HTTP and browser oracles.
