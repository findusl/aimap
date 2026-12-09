# UC 200 — Create a filtering rule

The user wants to tell the service which incoming emails to act on and what to do with them.

## Main flow

1. The user starts a rule for a saved connection.
2. The user defines the rule and saves it.
3. The service confirms that the rule was added.

## Business rules

Give the rule a descriptive title, at least one condition, and at least one action. The user chooses the rule's position among the connection's rules and whether to stop or continue checking later rules after a match.

### Conditions

| Condition | When it matches |
| --- | --- |
| Text | Choose the sender's display name, sender's email address, or subject. **Contains**, **starts with**, and **ends with** are case-sensitive. **Matches a regular expression** checks the field against the supplied pattern. |
| Multiple-choice AI question | The user supplies the question and answer options and chooses the option to check. |
| True-or-false AI question | The user supplies a yes-or-no question. The option checked is **yes**. |

For either AI condition, the model answers directly from the email in a single decision. The user must supply a minimum confidence for each question. It starts unset. The condition matches when the confidence in the checked option is at or above that minimum.

The user can apply **NOT** to the result of any condition and nest conditions using **all (AND)** or **any (OR)**.

### Actions

- **Move to folder.** As the user types a folder name or path, suggest matching folders in the connection's mailbox that can receive mail and show their full paths.
- **Mark as read.**

### Apply to existing inbox mail on save

This option is off each time the user opens a rule for creation or editing. When selected, a successful save runs the saved rule alone, once, on messages this connection has already [recorded as processed](uc-009-sort-incoming-email.md#business-rules) and that are still in its inbox at save time. Handle [sorting errors](uc-009-sort-incoming-email.md#sorting-errors) as for incoming mail.

If sorting is paused or interrupted while a message is still being evaluated, resume the saved rule's evaluation when sorting resumes and the message is still in the inbox. Leave mail that has since moved out of the inbox where it is.

While [dry run](uc-170-preview-connection-sorting.md#business-rules) is on, this option also considers inbox messages whose dry-run evaluation completed successfully, including those that matched no rules. The saved rule's actions are previewed.

## Alternative flows

### The rule is incomplete or invalid

The service identifies what needs correction, such as an invalid regular expression. The user can correct the rule and save it.

### The service cannot check the inbox for an opted-in save

The service keeps the saved rules as they were and explains that it could not check the inbox. The draft and its opt-in remain available for the user to retry.
