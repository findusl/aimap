# BT 025 — Legacy folder decoding preserves unrecognized wire spellings

**Requirement** — [Backend mailbox names](../4_technical-tweaks/backend.md#filtering-rules).

1. In separate rev1 scripted peer replies, list a canonical modified UTF-7 name and three names having invalid shifts. Include an extra sextet after complete UTF-16 units, a nonzero padding bit after a complete unit, and a superfluously shifted printable ASCII character.
2. Verify that the canonical name is displayed decoded. Verify that each invalid name appears with its original wire spelling.
