# BT 027 — A move result preserves a confirmed UID mapping and the command outcome

**Requirement** — [IMAP move actions](../4_technical-tweaks/backend.md#imap-move-actions).

1. Identify a source in a scripted peer's INBOX with UID 9 and validity 7. Request a native move to Archive. In separate sessions, return a successful COPYUID with explicit single UIDs, equal-endpoint source and destination ranges, or a mapping for multiple UIDs that does not identify a single destination for this request.
2. Verify Archive's exact destination UID and validity for each singleton mapping without another flag query. For the multi-UID response, verify a flag recheck confirms that the source is absent and the move succeeds with unknown destination UID.
3. Repeat with no mapping and the source absent at recheck. Compare a successful completion with a refusal. Verify a successful move with unknown destination UID and a missing source, respectively.
