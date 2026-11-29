# BT 051 — Explain an inbox deletion observed while confirming a move

**Requirements** — [UC 160 action attribution](../1_features/uc-160-view-connection-action-history.md#business-rules) and [UC 009 deletion handling](../1_features/uc-009-sort-incoming-email.md#the-email-is-marked-for-deletion).

The selected unread inbox message matches a rule to move it to Archive and then mark it read. Have the scripted command peer acknowledge the move without a usable destination mapping. The source readback cannot locate the original UID on the command session. Begin destination confirmation and observe the command session requesting Message-ID headers. At that point tell the sorter that the inbox watcher has observed the deletion flag for the original UID. Let the command peer return an unmarked matching message in Archive.

Verify the move is recorded as **Already done**. Its history reason explains that a matching message was found in Archive and that the inbox copy was marked for deletion during confirmation, and asks the user to check both folders. The later read is **Skipped** because of the deletion flag. The peer receives no additional write. The run leaves the original inbox UID eligible for sorting if the deletion flag is cleared.

Repeat with the same destination match and no observation of deletion. The move remains **Already done** with no reason. Repeat with the deletion observation and a different Message-ID in Archive. The uncertain move stays **Failed** and its reason explains the failure to confirm the move.
