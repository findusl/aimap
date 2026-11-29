# UC 160 move confirmation after a concurrent deletion

A submitted move remains **Already done** when AIMAP finds a matching destination message and observes the inbox copy marked for deletion during confirmation. The advisory describes both observations and asks the user to check both folders. The original inbox UID stays eligible for sorting if the flag is later cleared. The specification is in `5e7f7d0` and `35c5771`, and the reviewed implementation is `da00004`. [UC 160](../../../../1_features/uc-160-view-connection-action-history.md#business-rules)

## Original survivor

The earlier frozen browser campaign reported `e3156766137ac4e6` as survived. Removing the final deletion guard in that revision accepted the found destination and recorded **Already done** without an explanation. That native result remains part of the original report. [Original campaign](2026-11-29-uc160.md)

BT 051 delivers the independent deletion observation after the scripted command peer receives the destination FETCH and before it sends the matching response. With the original application the move was **Failed**. The exact original replacement was rebuilt twice and reached **Already done** with an absent reason both times. The reviewed application passes the advisory assertion and preserves the inbox copy's processing eligibility. The control cases cover a destination match without deletion and a failed lookup despite deletion. [BT 051](../../../../2_backend-tests/bt-051-deletion-during-move-confirmation.md)

## Incremental campaign

Compared with base `6a715e2`, the complete production inventory changed from 988 to 986 IDs. Four are new and six were removed. The native changed-line filter selects all four new IDs, with no new candidates outside the diff. The campaign used cargo-fallow 0.5.0, cargo-nextest 0.9.152, seed `aimap-fallow-v1` and the full set of 216 ordinary variants in a worktree frozen at `da00004`.

Two coverage-selected attempts stopped in the clean reference gate before issuing mutant verdicts. The first hit a rule-editor step timeout in TC 029-01 / cannot-answer. The exact archived clean replay passed its complete route. The second hit Chromium’s launch timeout before recording TC 002-18 / Option to check.

The full-registry recovery used the runner’s `--no-selection` option and passed all **216 clean** and **216 inactive-schema** controls. It finished in **60 minutes and 42 seconds**. Three candidates failed TC 013-14 / default, step 2 in both active runs. The surviving guard passed all 216 ordinary variants twice. A smaller coverage-selected run of TC 013-14 independently produced the same four statuses with green clean and inactive controls.

| ID | Full ordinary native verdict | Exact BT 051 observation |
| --- | --- | --- |
| `043f669c4c40c38c` | Killed | The false-return stub omits destination confirmation. The peer receives another source flag request. |
| `44c67bf3cab4a664` | Killed | The destination match no longer produces Already done. |
| `c64c5160ddb807d6` | Killed | The true-return stub resumes the unrecorded plan and repeats source preflight before confirming the destination. |
| `ff94292259846391` | Survived | The skipped read reports an unknown moved location instead of the observed deletion. |

The exact BT 051 replacements were rebuilt from the frozen source. Matched clean tests passed and each exact replacement failed twice. The native browser suite does not control the timing of a deletion notification during destination lookup. BT 051 supplies that observation at the wire boundary. The refreshed source catalogue is committed at `8ea0a27`. Execution traces and source-splice evidence are in `.local/uc160-late-deletion/`.

The full acceptance run covered **216 ordinary and four scale variants**. The final backend suites passed **37 Rust and 30 process-level tests**. Reviewed Action history references at 375 and 1280 pixels show the advisory attached to its move. All eight screenshot comparisons passed without update flags after the two reviewed references were updated.
