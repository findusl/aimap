# Open questions

## Another client marks a message read during evaluation

Should an already-set read flag count as a completed action? The proposed outcome keeps the message read and applies the other matching actions, including a move. [UC 009](1_features/uc-009-sort-incoming-email.md) · [TC 025-02](2_end-to-end-tests/connected/state-025-active-connection-to-imap-push-online-pending-message-marked-read-elsewhere.md#tc-025-02--a-matching-rule-moves-mail-already-marked-read-by-another-client)

## Another client moves a message during evaluation

Should sorting follow the message out of the inbox? The proposed outcome preserves the other client’s folder choice, skips the outstanding actions for this arrival, and continues with later mail. [UC 009](1_features/uc-009-sort-incoming-email.md) · [TC 026-02](2_end-to-end-tests/connected/state-026-active-connection-to-imap-push-online-pending-message-moved-elsewhere.md#tc-026-02--a-matching-ai-decision-leaves-mail-in-the-other-clients-chosen-folder)

## A later action fails after an earlier action succeeded

Should the earlier change stay in place? The proposed outcome retains the successful change. If a message moves successfully and marking it read then fails, the message stays unread in its destination. [UC 009](1_features/uc-009-sort-incoming-email.md#an-action-fails) · [TC 023-03](2_end-to-end-tests/connected/state-023-active-connection-to-imap-push-online-text-move-rule-before-ai-read-rule.md#tc-023-03--continue-sorting-after-the-mail-server-rejects-the-read-action)
