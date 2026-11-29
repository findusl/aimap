# BT 027 — A move result preserves a confirmed UID mapping and the command outcome

**Requirement** — [IMAP move actions](../4_technical-tweaks/backend.md#imap-move-actions).

1. Identify a source in a scripted peer's INBOX with UID 9 and validity 7. Request a native move to Archive. In separate sessions, return a successful COPYUID with explicit single UIDs, equal-endpoint source and destination ranges, or a mapping for multiple UIDs that does not identify a single destination for this request.
2. Verify Archive's exact destination UID and validity for each singleton mapping without another flag query. For the multi-UID response, verify a flag recheck confirms that the source is absent and the acknowledgement leaves the destination UID unconfirmed.
3. Repeat with no mapping and the source absent at recheck. Verify the result distinguishes an acknowledged move without a destination UID from a refused move with a missing source.
4. Send a matching-looking COPYUID in a tagged status for a different command, then acknowledge the pending command without its own mapping. Verify the other command's mapping is ignored and the destination UID remains unconfirmed.
5. Omit the mapping and show the source UID still in INBOX at recheck. If the server acknowledges the move, verify that the result says the message remained in place. If the server refuses the move, verify that the result says it was refused. [UC 160 action attribution](../1_features/uc-160-view-connection-action-history.md#business-rules)
